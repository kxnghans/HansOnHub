import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { SaveToVaultAdapter, SaveToVaultEntry } from "../browser-permissions";
import { resolveInfisicalApiToken } from "./readers";
import {
  buildVaultSubprocessEnv,
  detectPresetForSource,
  type CredentialProvider,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";

export interface WriterOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}
type Saved = { saved: boolean };
type Cli = Extract<RuntimeCredentialProvider, { kind: "cli" }>;
type Mcp = Extract<RuntimeCredentialProvider, { kind: "mcp" }>;
type InfisicalApi = Extract<RuntimeCredentialProvider, { kind: "infisical-api" }>;
const DEFAULT_TIMEOUT_MS = 15_000;

/** Spawn an approved vault CLI with literal args; the secret only travels on stdin (zeroized after) and output is discarded. */
function runWriteCli(src: Cli, args: string[], input: Buffer, timeoutMs: number): Promise<Saved> {
  return new Promise<Saved>((resolve) => {
    try {
      const child = spawn(src.executable, args, {
        env: buildVaultSubprocessEnv(src), stdio: ["pipe", "ignore", "ignore"], shell: false,
        windowsHide: true, timeout: timeoutMs, killSignal: "SIGKILL",
      });
      child.on("error", () => resolve({ saved: false }));
      child.on("close", (code) => resolve({ saved: code === 0 }));
      child.stdin.on("error", () => resolve({ saved: false }));
      child.stdin.end(input);
    } catch { resolve({ saved: false }); }
  }).finally(() => input.fill(0));
}

function loginItemWriter(src: Cli, bw: boolean, timeoutMs: number): SaveToVaultAdapter {
  return {
    provider: bw ? "bitwarden" : "1password",
    writeEntry({ origin, username, secretValue, accountLabel }) {
      // Only the official CLI receives the login, via stdin.
      const item = bw
        ? { type: 1, name: accountLabel, login: { username, password: secretValue, uris: [{ uri: origin, match: 3 }] } }
        : { category: "LOGIN", title: accountLabel, urls: [{ href: origin, primary: true }], fields: [
          { id: "username", type: "STRING", purpose: "USERNAME", value: username },
          { id: "password", type: "CONCEALED", purpose: "PASSWORD", value: secretValue },
        ] };
      const raw = Buffer.from(JSON.stringify(item));
      const input = bw ? Buffer.from(raw.toString("base64")) : raw;
      if (bw) raw.fill(0);
      return runWriteCli(src, bw ? ["create", "item", "--nointeraction"] : ["item", "create", "--vault", "Private", "-"], input, timeoutMs);
    },
  };
}

const flagValue = (args: readonly string[], flag: string): string | undefined => {
  const at = args.findIndex((arg) => arg === flag || arg.startsWith(flag + "="));
  if (at < 0) return undefined;
  return args[at]!.includes("=") ? args[at]!.slice(flag.length + 1) : args[at + 1];
};

const hostOf = (origin: string) => new URL(origin).hostname;
const entryTitle = (entry: SaveToVaultEntry) =>
  (entry.accountLabel || `${hostOf(entry.origin)} (${entry.username})`).replace(/[/\\]/g, "-").replace(/^-+/, "_");
const infisicalKey = (entry: SaveToVaultEntry) =>
  `HH_${hostOf(entry.origin)}_${entry.username}`.replace(/[^A-Za-z0-9]/g, "_").toUpperCase().slice(0, 128);

/** keepassxc-cli add; the entry password is read from stdin via -p. Reuses the database and key file of the read preset. */
function keepassWriter(src: Cli, timeoutMs: number): SaveToVaultAdapter | undefined {
  const keyAt = src.args.lastIndexOf("$key");
  const database = keyAt > 0 ? src.args[keyAt - 1] : undefined;
  const keyFile = flagValue(src.args, "-k");
  if (!database || database.startsWith("-") || database === keyFile) return undefined;
  return {
    provider: "keepassxc",
    writeEntry: (entry) => runWriteCli(src, [
      "add", "-q", "-u", entry.username, "--url", entry.origin, "-p", ...(keyFile ? ["-k", keyFile] : []),
      database, entryTitle(entry),
    ], Buffer.from(entry.secretValue + "\n"), timeoutMs),
  };
}

/** infisical secrets set KEY=@/dev/stdin into the configured projectId/environment/folder. POSIX only: no secret file on disk. */
function infisicalCliWriter(src: Cli, timeoutMs: number): SaveToVaultAdapter | undefined {
  if (process.platform === "win32") return undefined;
  const scope = (["--projectId", "--env", "--path"] as const).flatMap((flag) => {
    const value = flagValue(src.args, flag);
    return value ? [flag, value] : [];
  });
  return {
    provider: "infisical",
    writeEntry: (entry) => runWriteCli(src,
      ["secrets", "set", `${infisicalKey(entry)}=@/dev/stdin`, ...scope, "--silent"],
      Buffer.from(entry.secretValue), timeoutMs),
  };
}

function infisicalApiWriter(src: InfisicalApi, o: WriterOptions): SaveToVaultAdapter {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  return {
    provider: "infisical",
    async writeEntry(entry) {
      try {
        const auth = await resolveInfisicalApiToken(src._homeDir, src, fetchImpl);
        if (!auth.token) return { saved: false };
        const url = new URL(`/api/v3/secrets/raw/${encodeURIComponent(infisicalKey(entry))}`, src.apiUrl);
        const body = JSON.stringify({
          workspaceId: src.projectId, environment: src.environment, secretPath: src.folder,
          secretValue: entry.secretValue, type: "shared",
        });
        for (const method of ["POST", "PATCH"]) {
          const res = await fetchImpl(url, {
            method, body, redirect: "error", signal: AbortSignal.timeout(o.timeoutMs ?? 8_000),
            headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
          });
          if (res.ok) return { saved: true };
          if (method === "POST" && (res.status === 400 || res.status === 409)) continue; // exists: update it
          break;
        }
      } catch { /* never surface request details */ }
      return { saved: false };
    },
  };
}

function customCliWriter(src: Cli, timeoutMs: number): SaveToVaultAdapter {
  return {
    provider: "cli",
    writeEntry({ origin, username, secretValue, accountLabel }) {
      const input = Buffer.from(src.writeStdinMode === "password_line"
        ? secretValue + "\n"
        : JSON.stringify({ origin, username, secretValue, accountLabel }));
      return runWriteCli(src, src.writeArgs ?? [], input, timeoutMs);
    },
  };
}

function customMcpWriter(src: Mcp, timeoutMs: number): SaveToVaultAdapter {
  return {
    provider: "mcp",
    async writeEntry(entry) {
      const client = new Client({ name: "hansonhub-local-save", version: "1.0.0" });
      try {
        await client.connect(new StdioClientTransport({
          command: src.executable, args: src.args, env: buildVaultSubprocessEnv(src), stderr: "ignore",
        }), { timeout: Math.min(10_000, timeoutMs) });
        const values: Record<string, string> = Object.assign(Object.create(null), {
          $origin: entry.origin, $username: entry.username, $secret: entry.secretValue,
          $label: entry.accountLabel ?? "",
        });
        // Replace complete scalar values only. No evaluation, shell or string interpolation.
        const args = JSON.parse(JSON.stringify(src.writeInput), (_, v: unknown) =>
          typeof v === "string" && v in values ? values[v] : v);
        const result = await client.callTool({ name: src.writeTool!, arguments: args }, undefined, { timeout: timeoutMs });
        return { saved: !result.isError };
      } catch {
        return { saved: false };
      } finally {
        await client.close().catch(() => {});
      }
    },
  };
}

/** Pick the write adapter for one configured vault source, or `undefined` if it has no save path. */
export function sourceWriter(src: CredentialProvider, o: WriterOptions = {}): SaveToVaultAdapter | undefined {
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (src.kind === "infisical-api") return infisicalApiWriter(src, o);
  if (src.kind === "mcp") return src.writeTool && src.writeInput ? customMcpWriter(src, timeoutMs) : undefined;
  if (src.writeArgs) return customCliWriter(src, timeoutMs);
  switch (detectPresetForSource(src)) {
    case "bitwarden": return loginItemWriter(src, true, timeoutMs);
    case "1password": return loginItemWriter(src, false, timeoutMs);
    case "keepassxc": return keepassWriter(src, timeoutMs);
    case "infisical": return infisicalCliWriter(src, timeoutMs);
    default: return undefined;
  }
}
