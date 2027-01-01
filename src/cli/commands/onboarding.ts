import {
  HANSON_DEFAULT_HOST,
  buildOnboardingConfig,
  resolveCliInvocation,
  type CliInvocation,
  type ClientRecord,
} from "../../contracts/index.ts";
import type { HansonAdminClient } from "../client.ts";
import type { InfisicalScopePromptResult } from "../init.ts";
import {
  DAEMON_BOOT_POLL_MS,
  DAEMON_BOOT_TIMEOUT_MS,
  DEFAULT_GUEST_CLIENT_NAME,
  DEFAULT_GUEST_PROFILE_ID,
  DEFAULT_GUEST_PROFILE_NAME,
} from "./context.ts";
import {
  ensurePackagedSetupDaemon,
  isDaemonHealthy,
  verifyDaemonHome,
} from "./daemon-lifecycle.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INFISICAL_ENV_RE = /^[a-z0-9-]+$/;

export async function promptInfisicalScope(
  ask: (question: string) => Promise<string>,
  writeOut: (line: string) => void
): Promise<InfisicalScopePromptResult | null> {
  const rawProjectId = (
    await ask("Infisical Project ID (UUID, or Enter to configure later in Guest Console): ")
  ).trim();
  if (!rawProjectId) {
    return null;
  }
  if (!UUID_RE.test(rawProjectId)) {
    writeOut("Skipped Infisical scope (Project ID must be a UUID; configure later via `hansonhub vault connect infisical`).");
    return null;
  }
  const rawEnv = (await ask("Infisical environment [dev]: ")).trim() || "dev";
  if (!INFISICAL_ENV_RE.test(rawEnv)) {
    writeOut("Skipped Infisical scope (environment slug must be lowercase letters, digits, or hyphens).");
    return null;
  }
  const rawFolder = (await ask("Infisical folder [/browser]: ")).trim() || "/browser";
  const folder = rawFolder.startsWith("/") ? rawFolder : `/${rawFolder}`;
  return { projectId: rawProjectId, environment: rawEnv, folder };
}

function parseYesNo(answer: string, defaultYes: boolean): boolean {
  const normalized = answer.trim().toLowerCase();
  if (!normalized) return defaultYes;
  if (normalized === "y" || normalized === "yes") return true;
  if (normalized === "n" || normalized === "no") return false;
  return defaultYes;
}

export async function runPostLoginOnboarding(params: {
  homeDir: string;
  port: number;
  env: NodeJS.ProcessEnv;
  userHome?: string;
  cliInvocation?: CliInvocation;
  createClient: (port: number) => HansonAdminClient;
  ask: (question: string) => Promise<string>;
  writeOut: (line: string) => void;
  nonDefaultContext: boolean;
  explicitPort?: number;
  remoteMcpUrl: string;
}): Promise<void> {
  const { homeDir, port, env, createClient, ask, writeOut } = params;
  const command = (params.cliInvocation ?? resolveCliInvocation()).displayCommand;
  writeOut("");
  writeOut("Guided Device Setup (press Enter to accept defaults or skip optional steps):");

  const client = createClient(port);
  const startNow = parseYesNo(
    await ask("Start or reload the HansOnHub daemon now to bring this node online? [Y/n]: "),
    true
  );

  let daemonReady = false;
  let activeClient: ClientRecord | undefined;
  let activeProfileId: string | undefined;

  if (startNow) {
    let daemonHomeUntrusted = false;
    if (await isDaemonHealthy(client)) {
      try {
        await verifyDaemonHome(client, port, homeDir);
        await client.stopDaemon({ stopBrowsers: false });
        const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
        while (await isDaemonHealthy(client)) {
          if (Date.now() >= deadline) break;
          await Bun.sleep(DAEMON_BOOT_POLL_MS);
        }
      } catch {
        daemonHomeUntrusted = true;
        writeOut(`Daemon on port ${port} could not be verified or reloaded automatically; run "${command} stop" then "${command} up".`);
      }
    }

    if (!daemonHomeUntrusted && !(await isDaemonHealthy(client))) {
      const { eligibleManagedSetup } = await import("../managed-npm.ts");
      const setup = await ensurePackagedSetupDaemon({
        client,
        port,
        homeDir,
        env,
        eligible: eligibleManagedSetup({
          disabled: false,
          nonDefaultContext: params.nonDefaultContext,
          explicitPort: params.explicitPort,
          port,
          env,
        }),
      });
      if (setup.startup) {
        writeOut(`Startup: ${setup.startup}`);
      }
    }

    if (!daemonHomeUntrusted && (await isDaemonHealthy(client))) {
      try {
        await verifyDaemonHome(client, port, homeDir);
        daemonReady = true;
      } catch {
        daemonReady = false;
        writeOut(`Refused to send admin credentials to unverified service on port ${port}; run "${command} stop" then "${command} up".`);
      }
    }
    if (daemonReady) {
      const profiles = await client.listProfiles();
      let selected = profiles[0];
      try {
        const { profiles: discovered } = await client.discoverProfiles();
        if (discovered.length > 0 && profiles.length === 0) {
          writeOut("");
          discovered.forEach((item, index) => writeOut(`  ${index + 1}. ${item.name}`));
          const chosenIndex = Number(
            (await ask("Attach an existing browser profile by number (protected), or Enter for a fresh default profile: ")).trim()
          );
          const choice = Number.isInteger(chosenIndex) && chosenIndex > 0 ? discovered[chosenIndex - 1] : undefined;
          if (choice) {
            selected = await client.attachProfile({ ...choice, isProtected: true });
          }
        }
      } catch {
        // Discovery is optional; fall back cleanly to the default managed profile.
      }
      if (!selected) {
        selected = await client.createProfile({
          id: DEFAULT_GUEST_PROFILE_ID,
          name: DEFAULT_GUEST_PROFILE_NAME,
        });
      }
      activeProfileId = selected.id;

      const existingClients = (await client.listClients()).filter((c) => c.revokedAt === null);
      if (existingClients[0]) {
        activeClient = existingClients[0];
      } else {
        const created = await client.createClient(DEFAULT_GUEST_CLIENT_NAME);
        activeClient = created.client;
      }
      writeOut(`Daemon ready on http://${HANSON_DEFAULT_HOST}:${port} (profile: ${activeProfileId}).`);
    }
  }

  // Auto-detect local password vault CLIs (read-only; never runs provider commands during discovery).
  const [
    {
      configureInfisicalCliScope,
      detectInstalledVaultProviders,
      ensureVaultProviderConfig,
      inspectVaultHealth,
      verifyVaultHealth,
    },
    { detectInstalledAiClients, vaultSetupChoices, writeDetectedAiClientConfigs },
  ] = await Promise.all([
    import("../../browser/credential-provider.ts"),
    import("../init.ts"),
  ]);
  const detectedVaults = detectInstalledVaultProviders();
  const choices = vaultSetupChoices(detectedVaults);
  writeOut("");
  writeOut("Local Password Vault (optional — secrets stay strictly on this device):");
  choices.forEach(({ label }, index) => writeOut(`  ${index + 1}. ${label}`));
  const vaultAnswer = (await ask("Choose a password vault by number, or Enter to skip: ")).trim();
  const vaultIndex = Number(vaultAnswer);
  const selectedVault =
    Number.isInteger(vaultIndex) && vaultIndex > 0 ? choices[vaultIndex - 1]?.id ?? null : null;

  if (selectedVault) {
    if (selectedVault === "infisical") {
      try {
        ensureVaultProviderConfig(homeDir, "infisical");
        const scope = await promptInfisicalScope(ask, writeOut);
        if (scope) {
          configureInfisicalCliScope(homeDir, scope);
          const verified = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
          const inf = verified.find((v) => v.id === "infisical");
          writeOut(
            `Connected local Infisical CLI (${scope.folder}) — status: ${inf?.state ?? "needs_setup"} [${inf?.verification ?? "unverified"}]${inf?.setupHint ? ` (${inf.setupHint})` : ""}`
          );
        } else {
          writeOut(`Infisical CLI preset scaffolded. Finish scope setup in Guest Console or via "${command} vault connect infisical --project-id <uuid>".`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not save Infisical CLI setup.";
        writeOut(`Infisical setup note: ${msg}`);
      }
    } else if (selectedVault === "1password" || selectedVault === "bitwarden") {
      try {
        ensureVaultProviderConfig(homeDir, selectedVault);
        writeOut(`Local CLI preset scaffolded for ${selectedVault}. Sign in/unlock locally and verify in Guest Console -> Account & Devices -> Password Vaults.`);
      } catch {
        writeOut(`Finish ${selectedVault} setup in Guest Console -> Account & Devices -> Password Vaults.`);
      }
    } else {
      writeOut(`Finish ${selectedVault} setup in the local Guest Console (http://${HANSON_DEFAULT_HOST}:${port}/#account) so credentials stay strictly on this device.`);
    }
  }

  const userHome = params.userHome;
  const detectedAi = detectInstalledAiClients(userHome).filter((item) => item.detected);
  if (detectedAi.length > 0 && activeClient) {
    const names = detectedAi.map((item) => item.label).join(", ");
    const wireClients = parseYesNo(
      await ask(`Configure detected local AI clients (${names}) for HansOnHub MCP? [y/N]: `),
      false
    );
    if (wireClients) {
      const onboarding = buildOnboardingConfig({
        port,
        clientId: activeClient.id,
        cliInvocation: params.cliInvocation ?? resolveCliInvocation(),
      });
      const results = writeDetectedAiClientConfigs(
        userHome ?? (await import("node:os")).default.homedir(),
        onboarding.stdioConfig.command,
        onboarding.stdioConfig.args
      );
      for (const item of results) {
        writeOut(`  - ${item.label}: ${item.action === "written" ? "configured" : "skipped (invalid config)"}`);
      }
    }
  }

  writeOut("");
  writeOut(`Remote MCP:    ${params.remoteMcpUrl}`);
  writeOut(`Guest Console: http://${HANSON_DEFAULT_HOST}:${port}/`);
  if (daemonReady) {
    writeOut(`Tip:           Bind site logins with "${command} vault bind --profile ${activeProfileId ?? DEFAULT_GUEST_PROFILE_ID} --origin https://example.com --key <KEY> --kind login".`);
  }
}
