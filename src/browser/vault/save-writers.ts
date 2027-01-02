import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { SaveTargetDescriptor } from "@hansonhub/contracts/agent-secrets";
import {
  OPAQUE_SAVE_RECEIPT_PATTERN,
  type SaveToVaultAdapter,
  type SaveToVaultEntry,
  type SaveToVaultWriteResult,
} from "../browser-permissions";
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
  /** Optional provider key from `credential-providers.json` (used for target identity & label). */
  providerName?: string;
  /** Optional reviewed custom-vault adapter UUID (used for target identity & label). */
  adapterId?: string;
  /** Optional reviewed custom-vault digest pinned by operator approval. */
  pluginDigest?: string;
}

type Cli = Extract<RuntimeCredentialProvider, { kind: "cli" }>;
type Mcp = Extract<RuntimeCredentialProvider, { kind: "mcp" }>;
type InfisicalApi = Extract<RuntimeCredentialProvider, { kind: "infisical-api" }>;

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RECEIPT_BYTES = 64 * 1024;

function sanitizeLabelPart(raw: string, maxLen = 64): string {
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) cleaned += raw[i];
  }
  cleaned = cleaned.trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function buildSaveTarget(
  provider: SaveTargetDescriptor["provider"],
  sourceKey: string,
  destinationLabel: string,
  configParts: Record<string, unknown>,
): SaveTargetDescriptor {
  const label = sanitizeLabelPart(destinationLabel, 120) || provider;
  return {
    provider,
    targetId: `${provider}:${sha256Hex(`${provider}\0${sourceKey}`).slice(0, 16)}`,
    destinationLabel: label,
    configDigest: sha256Hex(JSON.stringify({ provider, ...configParts })),
  };
}

function parseOpaqueId(value: unknown): string | undefined {
  return typeof value === "string" && OPAQUE_SAVE_RECEIPT_PATTERN.test(value) ? value : undefined;
}

function extractOpaqueReceiptFromJson(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const direct = parseOpaqueId(obj.id);
  if (direct) return direct;
  if (obj.secret && typeof obj.secret === "object" && !Array.isArray(obj.secret)) {
    const secret = obj.secret as Record<string, unknown>;
    return parseOpaqueId(secret._id) ?? parseOpaqueId(secret.id);
  }
  return parseOpaqueId(obj._id);
}

function extractOpaqueReceiptFromBuffer(buf: Buffer): string | undefined {
  if (buf.length === 0 || buf.length > MAX_RECEIPT_BYTES) return undefined;
  try {
    const parsed: unknown = JSON.parse(buf.toString("utf8").trim());
    return extractOpaqueReceiptFromJson(parsed);
  } catch {
    return undefined;
  }
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  const code = (err as { code?: unknown }).code;
  return name === "TimeoutError" || name === "AbortError" || code === "ETIMEDOUT" || code === -32001;
}

/**
 * Spawn an approved vault CLI with literal args; the secret only travels on stdin (zeroized after).
 * Stderr is always discarded. Stdout is discarded unless `captureReceipt` is set for official
 * JSON-returning CLIs, in which case only a strictly validated opaque `id` is extracted and the
 * buffer is immediately zeroized.
 */
function runWriteCli(
  src: Cli,
  args: string[],
  input: Buffer,
  timeoutMs: number,
  options?: { captureReceipt?: boolean },
): Promise<SaveToVaultWriteResult> {
  const captureReceipt = options?.captureReceipt === true;
  const stdoutChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stdoutOverflow = false;
  let timedOut = false;
  let settled = false;

  return new Promise<SaveToVaultWriteResult>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let forceTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: SaveToVaultWriteResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      resolve(result);
    };

    try {
      const child = spawn(src.executable, args, {
        env: buildVaultSubprocessEnv(src),
        stdio: ["pipe", captureReceipt ? "pipe" : "ignore", "ignore"],
        shell: false,
        windowsHide: true,
        killSignal: "SIGKILL",
      });

      timer = setTimeout(() => {
        timedOut = true;
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        // Even if a grandchild inherits stdout and keeps it open past SIGKILL, settle cleanly.
        forceTimer = setTimeout(() => {
          try { child.stdout?.destroy(); } catch { /* ignore */ }
          finish({ saved: false, status: "unknown", errorCode: "SAVE_TIMEOUT_UNKNOWN" });
        }, 250);
        forceTimer.unref?.();
      }, timeoutMs);

      if (captureReceipt && child.stdout) {
        child.stdout.on("data", (chunk: Buffer | string) => {
          if (stdoutOverflow) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (stdoutBytes + buf.length > MAX_RECEIPT_BYTES) {
            stdoutOverflow = true;
            for (const part of stdoutChunks) part.fill(0);
            stdoutChunks.length = 0;
            buf.fill(0);
            return;
          }
          stdoutChunks.push(buf);
          stdoutBytes += buf.length;
        });
      }

      child.on("error", () => finish({ saved: false, status: "failed", errorCode: "SAVE_SPAWN_FAILED" }));
      child.on("close", (code) => {
        if (timedOut) {
          finish({ saved: false, status: "unknown", errorCode: "SAVE_TIMEOUT_UNKNOWN" });
          return;
        }
        if (code === 0) {
          let receipt: string | undefined;
          if (captureReceipt && !stdoutOverflow && stdoutChunks.length > 0) {
            const combined = Buffer.concat(stdoutChunks);
            try {
              receipt = extractOpaqueReceiptFromBuffer(combined);
            } finally {
              combined.fill(0);
            }
          }
          finish({ saved: true, status: "saved", ...(receipt ? { receipt } : {}) });
          return;
        }
        finish({ saved: false, status: "failed", errorCode: "SAVE_EXIT_FAILED" });
      });
      if (!child.stdin) {
        finish({ saved: false, status: "failed", errorCode: "SAVE_STDIN_FAILED" });
        return;
      }
      child.stdin.on("error", () => {
        if (timedOut) {
          finish({ saved: false, status: "unknown", errorCode: "SAVE_TIMEOUT_UNKNOWN" });
          return;
        }
        finish({ saved: false, status: "failed", errorCode: "SAVE_STDIN_FAILED" });
      });
      child.stdin.end(input);
    } catch {
      finish({ saved: false, status: "failed", errorCode: "SAVE_SPAWN_FAILED" });
    }
  }).finally(() => {
    input.fill(0);
    for (const part of stdoutChunks) part.fill(0);
    stdoutChunks.length = 0;
  });
}

const flagValue = (args: readonly string[], flag: string): string | undefined => {
  const at = args.findIndex((arg) => arg === flag || arg.startsWith(flag + "="));
  if (at < 0) return undefined;
  return args[at]!.includes("=") ? args[at]!.slice(flag.length + 1) : args[at + 1];
};

function loginItemWriter(src: Cli, bw: boolean, timeoutMs: number, o: WriterOptions): SaveToVaultAdapter {
  const vault = bw ? undefined : (flagValue(src.args, "--vault")?.trim() || "Private");
  const account = bw ? undefined : flagValue(src.args, "--account")?.trim();
  const provider = bw ? "bitwarden" : "1password";
  const label = bw
    ? (o.providerName && o.providerName !== "bitwarden" ? `Bitwarden (${sanitizeLabelPart(o.providerName, 48)})` : "Bitwarden")
    : account
      ? `1Password (${sanitizeLabelPart(vault ?? "Private", 48)} · ${sanitizeLabelPart(account, 48)})`
      : `1Password (${sanitizeLabelPart(vault ?? "Private", 48)})`;
  const sourceKey = bw
    ? `${o.providerName ?? "bitwarden"}|${src.executable}`
    : `${o.providerName ?? "1password"}|${src.executable}|${vault ?? "Private"}|${account ?? ""}`;
  const target = buildSaveTarget(provider, sourceKey, label, {
    kind: src.kind,
    executable: src.executable,
    vault: vault ?? null,
    account: account ?? null,
    envAllowlist: src.envAllowlist ?? [],
    providerName: o.providerName ?? null,
  });

  return {
    ...target,
    writeEntry({ origin, username, secretValue, accountLabel }) {
      // Only the official CLI receives the login, via stdin.
      const item = bw
        ? { type: 1, name: accountLabel, login: { username, password: secretValue, uris: [{ uri: origin, match: 3 }] } }
        : {
            category: "LOGIN",
            title: accountLabel,
            urls: [{ href: origin, primary: true }],
            fields: [
              { id: "username", type: "STRING", purpose: "USERNAME", value: username },
              { id: "password", type: "CONCEALED", purpose: "PASSWORD", value: secretValue },
            ],
          };
      const raw = Buffer.from(JSON.stringify(item));
      const input = bw ? Buffer.from(raw.toString("base64")) : raw;
      if (bw) raw.fill(0);
      const args = bw
        ? ["create", "item", "--nointeraction"]
        : [
            "item", "create",
            "--vault", vault ?? "Private",
            ...(account ? ["--account", account] : []),
            "--format", "json",
            "-",
          ];
      return runWriteCli(src, args, input, timeoutMs, { captureReceipt: true });
    },
  };
}

const hostOf = (origin: string) => new URL(origin).hostname;
const entryTitle = (entry: SaveToVaultEntry) =>
  (entry.accountLabel || `${hostOf(entry.origin)} (${entry.username})`).replace(/[/\\]/g, "-").replace(/^-+/, "_");
const infisicalKey = (entry: SaveToVaultEntry) =>
  `HH_${hostOf(entry.origin)}_${entry.username}`.replace(/[^A-Za-z0-9]/g, "_").toUpperCase().slice(0, 128);

/** keepassxc-cli add; the entry password is read from stdin via -p. Reuses the database and key file of the read preset. */
function keepassWriter(src: Cli, timeoutMs: number, o: WriterOptions): SaveToVaultAdapter | undefined {
  const keyAt = src.args.lastIndexOf("$key");
  const database = keyAt > 0 ? src.args[keyAt - 1] : undefined;
  const keyFile = flagValue(src.args, "-k");
  if (!database || database.startsWith("-") || database === keyFile) return undefined;
  const dbName = sanitizeLabelPart(basename(database), 64);
  const target = buildSaveTarget(
    "keepassxc",
    `${o.providerName ?? "keepassxc"}|${src.executable}|${database}`,
    `KeePassXC (${dbName})`,
    {
      kind: src.kind,
      executable: src.executable,
      database,
      keyFile: keyFile ?? null,
      envAllowlist: src.envAllowlist ?? [],
      providerName: o.providerName ?? null,
    },
  );
  return {
    ...target,
    writeEntry: (entry) => runWriteCli(
      src,
      ["add", "-q", "-u", entry.username, "--url", entry.origin, "-p", ...(keyFile ? ["-k", keyFile] : []), database, entryTitle(entry)],
      Buffer.from(entry.secretValue + "\n"),
      timeoutMs,
    ),
  };
}

function formatInfisicalScopeLabel(projectId?: string, environment?: string, folder?: string): string {
  const normalizedFolder = folder ? (folder.startsWith("/") ? folder : `/${folder}`) : "";
  const parts = [projectId, environment].filter(Boolean).join("/");
  const combined = `${parts}${normalizedFolder}`.trim();
  return combined ? `Infisical (${sanitizeLabelPart(combined, 96)})` : "Infisical";
}

/** infisical secrets set KEY=@/dev/stdin into the configured projectId/environment/folder. POSIX only: no secret file on disk. */
function infisicalCliWriter(src: Cli, timeoutMs: number, o: WriterOptions): SaveToVaultAdapter | undefined {
  if (process.platform === "win32") return undefined;
  const projectId = flagValue(src.args, "--projectId");
  const environment = flagValue(src.args, "--env");
  const folder = flagValue(src.args, "--path");
  const domain = flagValue(src.args, "--domain");
  const scope = (["--projectId", "--env", "--path", "--domain"] as const).flatMap((flag) => {
    const value = flagValue(src.args, flag);
    return value ? [flag, value] : [];
  });
  const target = buildSaveTarget(
    "infisical",
    `${o.providerName ?? "infisical"}|${src.executable}|${projectId ?? ""}|${environment ?? ""}|${folder ?? ""}|${domain ?? ""}`,
    formatInfisicalScopeLabel(projectId, environment, folder),
    {
      kind: src.kind,
      executable: src.executable,
      projectId: projectId ?? null,
      environment: environment ?? null,
      folder: folder ?? null,
      domain: domain ?? null,
      envAllowlist: src.envAllowlist ?? [],
      providerName: o.providerName ?? null,
    },
  );
  return {
    ...target,
    writeEntry: (entry) => runWriteCli(
      src,
      ["secrets", "set", `${infisicalKey(entry)}=@/dev/stdin`, ...scope, "--silent"],
      Buffer.from(entry.secretValue),
      timeoutMs,
    ),
  };
}

function infisicalApiWriter(src: InfisicalApi, o: WriterOptions): SaveToVaultAdapter {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const target = buildSaveTarget(
    "infisical",
    `${o.providerName ?? "infisical-api"}|${src.apiUrl}|${src.projectId}|${src.environment}|${src.folder}`,
    formatInfisicalScopeLabel(src.projectId, src.environment, src.folder),
    {
      kind: src.kind,
      apiUrl: src.apiUrl,
      authMode: src.authMode,
      projectId: src.projectId,
      environment: src.environment,
      folder: src.folder,
      providerName: o.providerName ?? null,
    },
  );
  return {
    ...target,
    async writeEntry(entry): Promise<SaveToVaultWriteResult> {
      try {
        const auth = await resolveInfisicalApiToken(src._homeDir, src, fetchImpl);
        if (!auth.token) return { saved: false, status: "failed", errorCode: "VAULT_AUTH_MISSING" };
        const url = new URL(`/api/v3/secrets/raw/${encodeURIComponent(infisicalKey(entry))}`, src.apiUrl);
        const body = JSON.stringify({
          workspaceId: src.projectId,
          environment: src.environment,
          secretPath: src.folder,
          secretValue: entry.secretValue,
          type: "shared",
        });
        const res = await fetchImpl(url, {
          method: "POST",
          body,
          redirect: "error",
          signal: AbortSignal.timeout(o.timeoutMs ?? 8_000),
          headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
        });
        if (res.ok) {
          let receipt: string | undefined;
          try {
            const text = await res.text();
            if (text.length > 0 && text.length <= MAX_RECEIPT_BYTES) {
              receipt = extractOpaqueReceiptFromJson(JSON.parse(text));
            }
          } catch { /* ignore non-JSON body */ }
          return { saved: true, status: "saved", ...(receipt ? { receipt } : {}) };
        }
        if (res.status === 409) {
          return { saved: false, status: "failed", errorCode: "SECRET_ALREADY_EXISTS" };
        }
        return { saved: false, status: "failed", errorCode: "INFISICAL_API_REJECTED" };
      } catch (err) {
        if (isTimeoutError(err)) {
          return { saved: false, status: "unknown", errorCode: "SAVE_TIMEOUT_UNKNOWN" };
        }
        return { saved: false, status: "failed", errorCode: "SAVE_REQUEST_FAILED" };
      }
    },
  };
}

function customCliWriter(src: Cli, timeoutMs: number, o: WriterOptions): SaveToVaultAdapter {
  const label = o.adapterId
    ? `Custom vault (${sanitizeLabelPart(o.adapterId.slice(0, 8), 16)})`
    : o.providerName
      ? `Custom vault (${sanitizeLabelPart(o.providerName, 48)})`
      : "Custom CLI vault";
  const target = buildSaveTarget(
    "cli",
    `${o.adapterId ?? o.providerName ?? "cli"}|${src.executable}`,
    label,
    {
      kind: src.kind,
      executable: src.executable,
      writeArgs: src.writeArgs ?? [],
      writeStdinMode: src.writeStdinMode ?? "json",
      envAllowlist: src.envAllowlist ?? [],
      adapterId: o.adapterId ?? null,
      providerName: o.providerName ?? null,
      pluginDigest: o.pluginDigest ?? null,
    },
  );
  return {
    ...target,
    writeEntry({ origin, username, secretValue, accountLabel }) {
      const input = Buffer.from(src.writeStdinMode === "password_line"
        ? secretValue + "\n"
        : JSON.stringify({ origin, username, secretValue, accountLabel }));
      return runWriteCli(src, src.writeArgs ?? [], input, timeoutMs);
    },
  };
}

function customMcpWriter(src: Mcp, timeoutMs: number, o: WriterOptions): SaveToVaultAdapter {
  const label = o.adapterId
    ? `Custom vault (${sanitizeLabelPart(o.adapterId.slice(0, 8), 16)})`
    : o.providerName
      ? `Custom vault (${sanitizeLabelPart(o.providerName, 48)})`
      : "Custom MCP vault";
  const target = buildSaveTarget(
    "mcp",
    `${o.adapterId ?? o.providerName ?? "mcp"}|${src.executable}|${src.writeTool ?? ""}`,
    label,
    {
      kind: src.kind,
      executable: src.executable,
      args: src.args,
      writeTool: src.writeTool ?? null,
      writeInput: src.writeInput ?? null,
      envAllowlist: src.envAllowlist ?? [],
      adapterId: o.adapterId ?? null,
      providerName: o.providerName ?? null,
      pluginDigest: o.pluginDigest ?? null,
    },
  );
  return {
    ...target,
    async writeEntry(entry): Promise<SaveToVaultWriteResult> {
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
        if (result.isError) return { saved: false, status: "failed", errorCode: "MCP_TOOL_ERROR" };
        return { saved: true, status: "saved" };
      } catch (err) {
        if (isTimeoutError(err)) {
          return { saved: false, status: "unknown", errorCode: "SAVE_TIMEOUT_UNKNOWN" };
        }
        return { saved: false, status: "failed", errorCode: "MCP_SAVE_FAILED" };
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
  if (src.kind === "mcp") return src.writeTool && src.writeInput ? customMcpWriter(src, timeoutMs, o) : undefined;
  if (src.writeArgs) return customCliWriter(src, timeoutMs, o);
  switch (detectPresetForSource(src)) {
    case "bitwarden": return loginItemWriter(src, true, timeoutMs, o);
    case "1password": return loginItemWriter(src, false, timeoutMs, o);
    case "keepassxc": return keepassWriter(src, timeoutMs, o);
    case "infisical": return infisicalCliWriter(src, timeoutMs, o);
    default: return undefined;
  }
}
