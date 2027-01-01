import { z } from "zod";
import {
  bindScopedInfisicalKey,
  configureInfisicalApiProvider,
  configureInfisicalCliScope,
  discoverInfisicalProjects,
  ensureVaultProviderConfig,
  inspectVaultHealth,
  listVaultKeyNamesForPortal,
  readInfisicalScopeMetadata,
  startInfisicalCliBrowserLogin,
} from "../../browser/credential-provider";
import { clearTakeoverVaultSearchCache } from "../../browser/takeover-vault";
import {
  VaultPluginIdSchema,
  allowedVaultPluginScope,
  decideVaultPluginProposal,
  listVaultPluginProposals,
} from "../../browser/vault-plugin-proposals";
import { HansonError, SafeIdentifierSchema } from "../../contracts/index.ts";
import { setupPurpose } from "../../contracts/vault-setup";
import { jsonResponse, readJsonBody } from "../http.ts";
import {
  isLocalLoopbackRequest,
  parseInput,
  safeDecodePathParam,
  type AdminRouteContext,
} from "./shared.ts";

const BitwardenBodySchema = z.union([
  z.object({ prepare: z.literal(true) }).strict(),
  z
    .object({
      email: z.string().trim().email().max(254).refine((value) => !value.startsWith("-")).optional(),
      password: z.string().min(1).max(2048).refine((value) => !value.includes("\0")),
    })
    .strict(),
]);

const VaultSetupTicketSchema = z.object({ purpose: setupPurpose }).strict();

const VaultBindingSchema = z
  .object({
    profileId: SafeIdentifierSchema,
    origin: z.string().max(320),
    vault: z.string().max(120),
    key: z.string().max(128),
    kind: z.enum(["secret", "login"]).optional(),
    username: z.string().trim().min(1).max(160).optional(),
    label: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const InfisicalDiscoverSchema = z
  .object({
    apiUrl: z.string().url().max(256).optional(),
    authMode: z.enum(["token", "universal_auth"]),
    token: z.string().max(4096).optional(),
    clientId: z.string().max(512).optional(),
    clientSecret: z.string().max(4096).optional(),
  })
  .strict();

const InfisicalCliLoginSchema = z
  .object({
    apiUrl: z.string().url().max(256).optional(),
  })
  .strict();

const InfisicalCliScopeSchema = z
  .object({
    projectId: z.string().uuid(),
    environment: z.string().regex(/^[a-z0-9-]+$/).max(64),
    folder: z.string().startsWith("/").max(128).optional(),
  })
  .strict();

const InfisicalApiSchema = z
  .object({
    apiUrl: z.string().url().max(256).optional(),
    projectId: z.string().uuid(),
    environment: z.string().regex(/^[a-z0-9-]+$/).max(64),
    folder: z.string().startsWith("/").max(128).optional(),
    authMode: z.enum(["token", "universal_auth"]).default("token"),
    token: z.string().max(4096).optional(),
    clientId: z.string().max(512).optional(),
    clientSecret: z.string().max(4096).optional(),
  })
  .strict();

export async function handleVaultRoutes(
  ctx: AdminRouteContext,
  request: Request,
  url: URL,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { options, homeDir, getPort, store, vaultPluginPolicy, notifyChange } = ctx;
  const { getRelayStatus } = options;

  if (method === "POST" && (pathname === "/api/vaults/verify" || pathname === "/api/vaults/bitwarden")) {
    if (!options.refreshVaultHealth) {
      throw new HansonError("FORBIDDEN", "Vault health refresh is unavailable.");
    }
    if (pathname === "/api/vaults/bitwarden") {
      if (!isLocalLoopbackRequest(url, getPort())) {
        throw new HansonError("FORBIDDEN", "Use the local Guest Console on the browser device.");
      }
      const current = () =>
        !request.signal.aborted &&
        !store.getSettings().paused &&
        !store.controls
          ?.read()
          .controls.vaults?.some((v) => v.id.toLowerCase() === "bitwarden" && !v.enabled);
      if (!current() || !options.bitwardenSession) {
        throw new HansonError("FORBIDDEN", "Bitwarden access is unavailable.");
      }
      const input = parseInput(BitwardenBodySchema, await readJsonBody(request));
      try {
        if (!current()) throw new Error();
        if ("prepare" in input) {
          const result = ensureVaultProviderConfig(homeDir, "bitwarden");
          if (
            !result.changed &&
            !inspectVaultHealth(homeDir).some((row) => row.id === "bitwarden" && row.configured)
          ) {
            throw new Error();
          }
        } else {
          await options.bitwardenSession(input, current);
        }
      } catch {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Bitwarden did not confirm access. Check the CLI login and device keychain.",
        );
      }
      store.appendAudit({ action: "admin.vault.bitwarden", decision: "allow", reasonCode: "OK" });
    }
    clearTakeoverVaultSearchCache();
    await options.refreshVaultHealth();
    return jsonResponse({ checked: true }, 200);
  }

  if (pathname === "/api/vaults/setup-ticket" && method === "POST") {
    if (
      !isLocalLoopbackRequest(url, getPort()) ||
      !options.vaultSetupEnrollment ||
      getRelayStatus?.().state !== "connected"
    ) {
      throw new HansonError(
        "FORBIDDEN",
        "Generate a setup code on the paired device while its Relay is connected.",
      );
    }
    const input = parseInput(VaultSetupTicketSchema, await readJsonBody(request));
    return jsonResponse(await options.vaultSetupEnrollment.issue(input.purpose), 201);
  }

  if (pathname === "/api/vaults/keys" && method === "GET") {
    const keys = await listVaultKeyNamesForPortal(homeDir);
    return jsonResponse({ keys }, 200);
  }

  if (pathname === "/api/vaults/bindings" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError("FORBIDDEN", "Vault bindings must be configured from the local dashboard.");
    }
    const input = parseInput(VaultBindingSchema, await readJsonBody(request));
    const assertEligible = () => {
      const profile = store.getProfile(input.profileId);
      if (!profile) throw new HansonError("PROFILE_NOT_FOUND", "Select an existing profile.");
      if (profile.isProtected) {
        throw new HansonError("FORBIDDEN", "Bindings cannot be added to a protected profile.");
      }
    };
    assertEligible();
    const result = await bindScopedInfisicalKey(homeDir, input, undefined, assertEligible);
    clearTakeoverVaultSearchCache();
    if (result.created) {
      store.appendAudit({
        profileId: input.profileId,
        action: "admin.vault.binding.add",
        decision: "allow",
        reasonCode: "OK",
      });
    }
    return jsonResponse(result, result.created ? 201 : 200);
  }

  if (pathname === "/api/vaults/infisical-scope" && method === "GET") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError(
        "FORBIDDEN",
        "Infisical scope metadata is only available from the local dashboard.",
      );
    }
    return jsonResponse(readInfisicalScopeMetadata(homeDir), 200);
  }

  if (pathname === "/api/vaults/infisical-discover" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError(
        "FORBIDDEN",
        "Infisical project discovery must run from the local dashboard.",
      );
    }
    const input = parseInput(InfisicalDiscoverSchema, await readJsonBody(request));
    const discovered = await discoverInfisicalProjects(input);
    return jsonResponse(discovered, 200);
  }

  if (pathname === "/api/vaults/infisical-cli-login" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError(
        "FORBIDDEN",
        "Infisical CLI sign-in must be started from the local dashboard.",
      );
    }
    const rawBody = await readJsonBody(request).catch(() => ({}));
    const input = parseInput(InfisicalCliLoginSchema, rawBody ?? {});
    const result = await startInfisicalCliBrowserLogin({ ...input, signal: options.loginSignal });
    store.appendAudit({
      action: "admin.vault.infisical_cli.login_start",
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse(result, 200);
  }

  if (pathname === "/api/vaults/infisical-cli" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError(
        "FORBIDDEN",
        "Infisical CLI scope must be configured from the local dashboard.",
      );
    }
    const input = parseInput(InfisicalCliScopeSchema, await readJsonBody(request));
    const result = configureInfisicalCliScope(homeDir, input);
    clearTakeoverVaultSearchCache();
    store.appendAudit({
      action: "admin.vault.infisical_cli.configure",
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse(result, 200);
  }

  if (pathname === "/api/vaults/infisical-api" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
      throw new HansonError(
        "FORBIDDEN",
        "Infisical Direct API must be configured from the local dashboard.",
      );
    }
    const input = parseInput(InfisicalApiSchema, await readJsonBody(request));
    const result = configureInfisicalApiProvider(homeDir, input);
    clearTakeoverVaultSearchCache();
    store.appendAudit({
      action: "admin.vault.infisical_api.configure",
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse(result, 200);
  }

  // These transient local plugin decisions are never copied to Cloud or passed through Relay.
  if (pathname === "/api/vaults/plugin-proposals" && method === "GET") {
    return jsonResponse({
      proposals: listVaultPluginProposals(homeDir, (scope) =>
        allowedVaultPluginScope(store, vaultPluginPolicy, scope),
      ),
    });
  }

  const vaultPluginDecision = /^\/api\/vaults\/plugin-proposals\/([^/]+)\/(approve|deny)$/.exec(
    pathname,
  );
  if (vaultPluginDecision && method === "POST") {
    const id = parseInput(
      VaultPluginIdSchema,
      safeDecodePathParam(vaultPluginDecision[1], "adapter request"),
    );
    const approve = vaultPluginDecision[2] === "approve";
    const proposal = decideVaultPluginProposal(homeDir, id, approve, (scope) =>
      allowedVaultPluginScope(store, vaultPluginPolicy, scope),
    );
    store.appendAudit({
      clientId: proposal.clientId,
      profileId: proposal.profileId,
      origin: proposal.origin,
      action: "admin.vault_plugin.decision",
      decision: approve ? "allow" : "deny",
      reasonCode: approve ? "LOCAL_ADAPTER_APPROVED" : "LOCAL_ADAPTER_DENIED",
    });
    notifyChange("vault_plugin");
    return jsonResponse({ ok: true });
  }

  return null;
}
