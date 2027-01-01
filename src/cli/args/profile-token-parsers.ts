import { z } from "zod";
import {
  DefaultBrowserSelectorSchema,
  HansonError,
  HttpUrlInputSchema,
  parseCanonicalOrigin,
} from "../../contracts/schemas";
import {
  getBooleanFlag,
  getStringFlag,
  parseAgainstSpec,
  parseDisplayName,
  parseNonEmptyId,
  parseOptionalPort,
  parseProfileId,
} from "./helpers";
import type { ParsedCliCommand } from "./types";

/** Parse `hansonhub profile ...` subcommands with strict argument validation. */
export function parseProfileCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "rename": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.rename");
      return {
        command: "profile",
        subcommand: "rename",
        profileId: parseProfileId(positionals[0] ?? ""),
        name: parseDisplayName(positionals[1] ?? "", "profile name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }
    case "sign-in": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.sign-in");
      const account = getStringFlag(flags, "--account")?.trim();
      if (account !== undefined && !z.email().safeParse(account).success) {
        throw new HansonError("VALIDATION_ERROR", "--account must be a Google account email address");
      }
      return {
        command: "profile",
        subcommand: "sign-in",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        finish: getBooleanFlag(flags, "--finish"),
        ...(account !== undefined ? { account } : {}),
      };
    }
    case "list": {
      const { flags } = parseAgainstSpec(subRest, "profile.list");
      return {
        command: "profile",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "create": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.create");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawName = getStringFlag(flags, "--name") ?? profileId;
      return {
        command: "profile",
        subcommand: "create",
        profileId,
        name: parseDisplayName(rawName, "profile name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "launch": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.launch");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawUrl = getStringFlag(flags, "--url");
      let initialUrl: string | undefined;
      if (rawUrl !== undefined) {
        const parsedUrl = HttpUrlInputSchema.safeParse(rawUrl);
        if (!parsedUrl.success) {
          throw new HansonError("VALIDATION_ERROR", "Invalid --url: expected http:// or https:// URL");
        }
        initialUrl = parsedUrl.data;
      }
      return {
        command: "profile",
        subcommand: "launch",
        profileId,
        headless: getBooleanFlag(flags, "--headless"),
        initialUrl,
        browserPath: getStringFlag(flags, "--browser-path"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "stop": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.stop");
      return {
        command: "profile",
        subcommand: "stop",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "status": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.status");
      return {
        command: "profile",
        subcommand: "status",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "delete": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.delete");
      return {
        command: "profile",
        subcommand: "delete",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "attach": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.attach");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawName = getStringFlag(flags, "--name");
      if (rawName === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --name <name>");
      }
      const name = parseDisplayName(rawName, "profile name");
      const rawCdp = getStringFlag(flags, "--cdp")?.trim();
      const rawUserDataDir = getStringFlag(flags, "--user-data-dir")?.trim();
      const rawDefaultBrowser = getStringFlag(flags, "--default-browser")?.trim().toLowerCase();
      const targetCount =
        Number(Boolean(rawCdp)) + Number(Boolean(rawUserDataDir)) + Number(Boolean(rawDefaultBrowser));
      if (targetCount === 0) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Specify --default-browser <auto|chrome|brave|edge|chromium>, --cdp <url>, or --user-data-dir <path> when attaching a profile"
        );
      }
      if (targetCount > 1) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Pass only one of --default-browser, --cdp, or --user-data-dir"
        );
      }
      let defaultBrowser: string | undefined;
      if (rawDefaultBrowser) {
        const parsedBrowser = DefaultBrowserSelectorSchema.safeParse(rawDefaultBrowser);
        if (!parsedBrowser.success) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Invalid --default-browser "${rawDefaultBrowser}". Use auto, chrome, chrome-beta, chrome-canary, chrome-dev, chromium, edge, brave, or vivaldi.`
          );
        }
        defaultBrowser = parsedBrowser.data;
      }
      let cdpUrl: string | undefined;
      if (rawCdp) {
        let parsedCdp: URL;
        try {
          parsedCdp = new URL(rawCdp);
        } catch {
          throw new HansonError("VALIDATION_ERROR", "Invalid --cdp URL format");
        }
        const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
        const validScheme = parsedCdp.protocol === "http:" || parsedCdp.protocol === "ws:";
        if (!validScheme || !loopbackHosts.has(parsedCdp.hostname.toLowerCase())) {
          throw new HansonError(
            "VALIDATION_ERROR",
            "--cdp must point to a local loopback http:// or ws:// endpoint (127.0.0.1, localhost, or ::1)"
          );
        }
        cdpUrl = parsedCdp.toString();
      }
      return {
        command: "profile",
        subcommand: "attach",
        profileId,
        name,
        ...(cdpUrl !== undefined ? { cdpUrl } : {}),
        ...(defaultBrowser !== undefined ? { defaultBrowser } : {}),
        profileDirectory: getStringFlag(flags, "--profile-directory"),
        ...(rawUserDataDir ? { userDataDir: rawUserDataDir } : {}),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "clear-cookies": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.clear-cookies");
      const rawOrigin = getStringFlag(flags, "--origin");
      if (rawOrigin === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --origin <origin>");
      }
      return {
        command: "profile",
        subcommand: "clear-cookies",
        profileId: parseProfileId(positionals[0] ?? ""),
        origin: parseCanonicalOrigin(rawOrigin),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "resume": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.resume");
      const rawOrigin = getStringFlag(flags, "--origin");
      const rawAckPending = getStringFlag(flags, "--ack-pending")?.trim();
      return {
        command: "profile",
        subcommand: "resume",
        profileId: parseProfileId(positionals[0] ?? ""),
        ...(rawOrigin !== undefined ? { origin: parseCanonicalOrigin(rawOrigin) } : {}),
        force: getBooleanFlag(flags, "--force"),
        ...(rawAckPending ? { ackPending: rawAckPending } : {}),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown profile subcommand "${subcommand}". Run hansonhub profile --help.`
      );
  }
}

/** Parse `hansonhub token ...` subcommands for MCP client bearer tokens. */
export function parseTokenCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "create": {
      const { positionals, flags } = parseAgainstSpec(subRest, "token.create");
      return {
        command: "token",
        subcommand: "create",
        name: parseDisplayName(positionals[0] ?? "", "client name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "list": {
      const { flags } = parseAgainstSpec(subRest, "token.list");
      return {
        command: "token",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "rotate": {
      const { positionals, flags } = parseAgainstSpec(subRest, "token.rotate");
      return {
        command: "token",
        subcommand: "rotate",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "revoke": {
      const { positionals, flags } = parseAgainstSpec(subRest, "token.revoke");
      return {
        command: "token",
        subcommand: "revoke",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown token subcommand "${subcommand}". Run hansonhub token --help.`
      );
  }
}

/** Parse `hansonhub approvals ...` subcommands for single-use write approvals. */
export function parseApprovalsCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "list": {
      const { flags } = parseAgainstSpec(subRest, "approvals.list");
      return {
        command: "approvals",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "approve": {
      const { positionals, flags } = parseAgainstSpec(subRest, "approvals.approve");
      return {
        command: "approvals",
        subcommand: "approve",
        approvalId: parseNonEmptyId(positionals[0] ?? "", "approvalId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "deny": {
      const { positionals, flags } = parseAgainstSpec(subRest, "approvals.deny");
      return {
        command: "approvals",
        subcommand: "deny",
        approvalId: parseNonEmptyId(positionals[0] ?? "", "approvalId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown approvals subcommand "${subcommand}". Run hansonhub approvals --help.`
      );
  }
}
