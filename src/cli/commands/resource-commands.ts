import { HansonError } from "../../contracts/index.ts";
import type { ParsedCliCommand } from "../args.ts";
import {
  formatApproval,
  formatApprovals,
  formatBlockedOrigins,
  formatClients,
  formatCreatedClient,
  formatJson,
  formatPolicies,
  formatProfileStatus,
  formatProfiles,
  formatRotatedClient,
} from "../format.ts";
import type { CliRuntimeDeps } from "./context.ts";

export async function runProfileCommand(
  parsed: Extract<ParsedCliCommand, { command: "profile" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, writeOut, createClient, context } = deps;
  const client = createClient(parsed.port);
  switch (parsed.subcommand) {
    case "rename": {
      const profile = await client.updateProfile(parsed.profileId, { name: parsed.name });
      writeOut(parsed.json ? formatJson(profile) : "Renamed profile " + profile.id);
      return 0;
    }
    case "sign-in": {
      const { operatorSignIn } = await import("../operator-sign-in");
      const result = await operatorSignIn(client, homeDir, parsed.profileId, parsed.finish, parsed.account);
      writeOut(result);
      return result === "verified" ? 0 : 1;
    }
    case "list": {
      const profiles = await client.listProfiles();
      writeOut(formatProfiles(profiles, parsed.json));
      return 0;
    }
    case "create": {
      const profile = await client.createProfile({
        id: parsed.profileId,
        name: parsed.name,
      });
      writeOut(
        parsed.json
          ? formatJson(profile)
          : `Created profile "${profile.id}" (${profile.name}) at ${profile.userDataDir}`
      );
      return 0;
    }
    case "launch": {
      const runtime = await client.launchProfile(parsed.profileId, {
        headless: parsed.headless,
        initialUrl: parsed.initialUrl,
        browserPath: parsed.browserPath,
      });
      if (runtime.signInNotice && !parsed.json) (context.stderr ?? console.error)("Pinned browser missing. Using Playwright Chromium. Sign in again if needed.");
      writeOut(
        parsed.json
          ? formatJson(runtime)
          : `Profile "${runtime.profileId}" browser running (PID ${runtime.pid}, CDP port ${runtime.cdpPort})`
      );
      return 0;
    }
    case "stop": {
      const result = await client.stopProfile(parsed.profileId);
      writeOut(
        parsed.json
          ? formatJson({ profileId: parsed.profileId, ...result })
          : result.stopped
            ? `Stopped Chromium browser for profile "${parsed.profileId}".`
            : `Profile "${parsed.profileId}" browser was already stopped.`
      );
      return 0;
    }
    case "status": {
      const status = await client.profileStatus(parsed.profileId);
      writeOut(formatProfileStatus(parsed.profileId, status, parsed.json));
      return 0;
    }
    case "delete": {
      const result = await client.deleteProfile(parsed.profileId);
      writeOut(
        parsed.json
          ? formatJson({ profileId: parsed.profileId, ...result })
          : `Deleted profile "${parsed.profileId}".`
      );
      return 0;
    }
    case "attach": {
      const attached = await client.attachProfileDetailed({
        id: parsed.profileId,
        name: parsed.name,
        ...(parsed.cdpUrl !== undefined ? { cdpUrl: parsed.cdpUrl } : {}),
        ...(parsed.defaultBrowser !== undefined ? { defaultBrowser: parsed.defaultBrowser } : {}),
        profileDirectory: parsed.profileDirectory,
        ...(parsed.userDataDir !== undefined ? { userDataDir: parsed.userDataDir } : {}),
      });
      if (parsed.json) {
        // Preserve the top-level ProfileRecord JSON shape for backwards compatibility while
        // appending optional everyday-browser discovery metadata.
        writeOut(
          formatJson({
            ...attached.profile,
            ...(attached.remoteDebuggingActive !== undefined
              ? { remoteDebuggingActive: attached.remoteDebuggingActive }
              : {}),
            ...(attached.inspectUrl ? { inspectUrl: attached.inspectUrl } : {}),
          })
        );
      } else {
        const lines = [`Attached unmanaged profile "${attached.profile.id}" (${attached.profile.name})`];
        if (attached.remoteDebuggingActive === true) {
          lines.push("Live remote debugging detected — ready to co-browse in an isolated HansOnHub tab.");
        } else if (attached.remoteDebuggingActive === false && attached.inspectUrl) {
          lines.push(`Next step: open ${attached.inspectUrl} in that browser and toggle Remote debugging on (no restart needed).`);
        }
        writeOut(lines.join("\n"));
      }
      return 0;
    }
    case "clear-cookies": {
      const result = await client.clearProfileCookies(parsed.profileId, parsed.origin);
      writeOut(
        parsed.json
          ? formatJson(result)
          : `Cleared cookies and site storage for ${result.origin} in profile "${parsed.profileId}".`
      );
      return 0;
    }
    case "resume": {
      const profiles = await client.listProfiles();
      const target = profiles.find((p) => p.id.toLowerCase() === parsed.profileId.toLowerCase()) as
        | (typeof profiles[number] & { recovery?: { paused?: boolean; pending?: string | null; origin?: string | null } })
        | undefined;
      if (!target) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found.`);
      }
      if (parsed.ackPending && !parsed.force) throw new HansonError("VALIDATION_ERROR", "--ack-pending requires --force.");
      if (target.recovery && !target.recovery.paused && !parsed.ackPending) {
        writeOut(
          parsed.json
            ? formatJson({ profileId: target.id, paused: false, resumed: false })
            : `Profile "${target.id}" is already active (not paused).`
        );
        return 0;
      }
      if (target.recovery?.pending && !parsed.ackPending) {
        throw new HansonError(
          "UNKNOWN_OUTCOME",
          `Profile "${target.id}" has an interrupted write (${target.recovery.origin ?? "unknown origin"}, opId: ${target.recovery.pending}). Inspect the site and resume from the Control Portal, or pass --force --ack-pending ${target.recovery.pending}.`,
        );
      }
      const effectiveOrigin = parsed.origin ?? target.recovery?.origin ?? undefined;
      const result = await client.resumeProfile(target.id, {
        ...(effectiveOrigin ? { origin: effectiveOrigin } : {}),
        pending: parsed.ackPending ?? null,
        ...(parsed.ackPending ? { ackPending: parsed.ackPending } : {}),
        force: parsed.force || target.recovery?.pending == null,
      });
      writeOut(
        parsed.json
          ? formatJson({ ...result, resumed: true })
          : parsed.ackPending ? "Acknowledged interrupted write." : `Resumed profile "${target.id}". Agents can now access this profile again.`
      );
      return 0;
    }
  }
}

export async function runTokenCommand(
  parsed: Extract<ParsedCliCommand, { command: "token" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { writeOut, resolvePort, createClient } = deps;
  const client = createClient(parsed.port);
  switch (parsed.subcommand) {
    case "create": {
      const created = await client.createClient(parsed.name);
      writeOut(formatCreatedClient(created, parsed.json));
      return 0;
    }
    case "list": {
      const clients = await client.listClients();
      writeOut(formatClients(clients, parsed.json));
      return 0;
    }
    case "rotate": {
      const rotated = await client.rotateClientToken(parsed.clientId);
      writeOut(formatRotatedClient(rotated, resolvePort(parsed.port), parsed.json));
      return 0;
    }
    case "revoke": {
      const result = await client.deleteClient(parsed.clientId);
      writeOut(
        parsed.json
          ? formatJson({ clientId: parsed.clientId, ...result })
          : `Revoked MCP client "${parsed.clientId}".`
      );
      return 0;
    }
  }
}

export async function runPolicyAccessCommand(
  parsed: Extract<ParsedCliCommand, { command: "allow" | "deny" | "policies" | "blocked" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { writeOut, createClient } = deps;
  switch (parsed.command) {
    case "allow": {
      const policy = await createClient(parsed.port).grantPolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
        readAllowed: true,
        interactMode: parsed.interactMode,
      });
      writeOut(
        parsed.json
          ? formatJson(policy)
          : `Allowed ${policy.clientId} -> ${policy.profileId} @ ${policy.origin} (read=allow, interact=${policy.interactMode})`
      );
      return 0;
    }

    case "deny": {
      const result = await createClient(parsed.port).revokePolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
      });
      writeOut(
        parsed.json
          ? formatJson({
              clientId: parsed.clientId,
              profileId: parsed.profileId,
              origin: parsed.origin,
              ...result,
            })
          : `Revoked access for ${parsed.clientId} -> ${parsed.profileId} @ ${parsed.origin}`
      );
      return 0;
    }

    case "policies": {
      const policies = await createClient(parsed.port).listPolicies({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        activeOnly: true,
      });
      writeOut(formatPolicies(policies, parsed.json));
      return 0;
    }

    case "blocked": {
      const client = createClient(parsed.port);
      if (parsed.clear) {
        const result = await client.clearBlockedOrigins({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
        });
        writeOut(
          parsed.json
            ? formatJson({
                ...(parsed.clientId ? { clientId: parsed.clientId } : {}),
                ...(parsed.profileId ? { profileId: parsed.profileId } : {}),
                ...result,
              })
            : "Cleared blocked companion origins."
        );
        return 0;
      }

      const entries = await client.listBlockedOrigins({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
      });
      writeOut(formatBlockedOrigins(entries, parsed.json));
      return 0;
    }
  }
}

export async function runApprovalsCommand(
  parsed: Extract<ParsedCliCommand, { command: "approvals" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { writeOut, createClient } = deps;
  const client = createClient(parsed.port);
  switch (parsed.subcommand) {
    case "list": {
      const approvals = await client.listApprovals();
      writeOut(formatApprovals(approvals, parsed.json));
      return 0;
    }
    case "approve": {
      const updated = await client.approveAction(parsed.approvalId);
      writeOut(formatApproval(updated, parsed.json));
      return 0;
    }
    case "deny": {
      const updated = await client.denyAction(parsed.approvalId);
      writeOut(formatApproval(updated, parsed.json));
      return 0;
    }
  }
}
