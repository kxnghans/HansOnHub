import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { HansonError, isAbsoluteFilesystemPath } from "../../contracts";
import {
  assertSourceInsideStaging,
  assertTransferAuthorized,
  safeStorageTimeoutMs,
  type DeliveryResult,
  type DestinationConfig,
  type ExecFileImpl,
  type StorageAdapter,
  type StorageDeliveryContext,
  type StorageValidationOptions,
} from "./types";

const ALLOWED_TEMPLATE_TOKENS = new Set(["$file", "$filename", "$sha256", "$bytes"]);

const FORBIDDEN_SHELL_BASENAMES = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "csh",
  "tcsh",
  "ksh",
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
]);

const DEFAULT_CUSTOM_CLI_ARGS = [
  "--file",
  "$file",
  "--filename",
  "$filename",
  "--sha256",
  "$sha256",
  "--bytes",
  "$bytes",
] as const;

const customCliReceiptSchema = z.object({
  ok: z.literal(true),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
});

const defaultExecFile: ExecFileImpl = (file, args, options) =>
  promisify(execFile)(file, [...args], {
    signal: options.signal,
    timeout: options.timeout,
    windowsHide: options.windowsHide,
    env: options.env,
    maxBuffer: options.maxBuffer,
  }) as Promise<{ stdout: string; stderr: string }>;

function resolveAllowedExecutables(options?: StorageValidationOptions): readonly string[] | undefined {
  if (options?.allowedExecutables && options.allowedExecutables.length > 0) {
    return options.allowedExecutables;
  }
  const envRaw = options?.env?.HANSONHUB_ALLOWED_DELIVERY_EXECUTABLES?.trim();
  if (!envRaw) return undefined;
  const entries = envRaw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return entries.length > 0 ? entries : undefined;
}

function validateExecutablePath(executable: string | undefined, options?: StorageValidationOptions): string {
  if (!executable || !isAbsoluteFilesystemPath(executable)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      'Provider "custom_cli" requires an absolute executable path.',
      { reasonCode: "INVALID_EXECUTABLE" },
    );
  }
  if (executable.includes("\0")) {
    throw new HansonError("VALIDATION_ERROR", "Executable path contains invalid characters.");
  }
  const normalized = path.normalize(executable);
  const rawSegments = executable.split(/[\\/]/);
  if (rawSegments.some((seg) => seg === "..")) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Executable path must not contain relative parent segments.",
      { reasonCode: "INVALID_EXECUTABLE" },
    );
  }
  const base = (normalized.split(/[\\/]/).at(-1) ?? "").toLowerCase();
  if (FORBIDDEN_SHELL_BASENAMES.has(base)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Raw shell interpreters are forbidden as custom_cli executables.",
      { reasonCode: "SHELL_INTERPRETER_FORBIDDEN" },
    );
  }
  const allowlist = resolveAllowedExecutables(options);
  if (allowlist) {
    const allowedNormalized = new Set(allowlist.map((entry) => path.normalize(entry)));
    if (!allowedNormalized.has(normalized)) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Executable path is not in the operator delivery allowlist.",
        { reasonCode: "EXECUTABLE_NOT_ALLOWLISTED" },
      );
    }
  }
  return normalized;
}

function validateTemplateArgs(args: readonly string[] | undefined): string[] {
  const effective = args ? [...args] : [...DEFAULT_CUSTOM_CLI_ARGS];
  for (const arg of effective) {
    if (arg.includes("\0")) {
      throw new HansonError("VALIDATION_ERROR", "custom_cli argument contains invalid characters.");
    }
    const tokenMatches = arg.match(/\$[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
    for (const token of tokenMatches) {
      if (!ALLOWED_TEMPLATE_TOKENS.has(token)) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Unsupported custom_cli template token "${token}". Allowed tokens: $file, $filename, $sha256, $bytes.`,
        );
      }
    }
  }
  return effective;
}

function expandTemplateArg(
  template: string,
  values: { file: string; filename: string; sha256: string; bytes: string },
): string {
  return template.replace(/\$file\b|\$filename\b|\$sha256\b|\$bytes\b/g, (token) => {
    switch (token) {
      case "$file":
        return values.file;
      case "$filename":
        return values.filename;
      case "$sha256":
        return values.sha256;
      case "$bytes":
        return values.bytes;
      default:
        return token;
    }
  });
}

function buildMinimalCliEnv(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const allowedKeys = ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL"];
  const minimal: NodeJS.ProcessEnv = {};
  for (const key of allowedKeys) {
    const value = env[key];
    if (value !== undefined) {
      minimal[key] = value;
    }
  }
  return minimal;
}

/**
 * Delivers staged files via an operator-configured absolute executable (`shell: false`)
 * using safe template arguments (`$file`, `$filename`, `$sha256`, `$bytes`).
 * Requires a JSON receipt `{ ok: true, sha256 }` matching the source digest.
 */
export const customCliAdapter: StorageAdapter = {
  family: "custom_cli",
  providers: ["custom_cli"],
  verification: "remote",
  description: "Allowlisted operator CLI executable (shell: false) returning a verified SHA-256 JSON receipt.",

  validate(target: DestinationConfig, options?: StorageValidationOptions): DestinationConfig {
    validateExecutablePath(target.executable, options);
    validateTemplateArgs(target.args);
    return target;
  },

  async deliver(ctx: StorageDeliveryContext): Promise<DeliveryResult> {
    assertTransferAuthorized(ctx);
    const executable = validateExecutablePath(ctx.target.executable, {
      allowLoopback: ctx.allowLoopback,
      env: ctx.env,
      allowedExecutables: ctx.allowedExecutables,
    });
    const source = assertSourceInsideStaging(ctx.home, ctx.receipt.stagingRelativePath);
    const templateArgs = validateTemplateArgs(ctx.target.args);
    const resolvedArgs = templateArgs.map((arg) =>
      expandTemplateArg(arg, {
        file: source,
        filename: ctx.deliveryName,
        sha256: ctx.receipt.sha256,
        bytes: String(ctx.receipt.bytes),
      }),
    );

    const runExec = ctx.execFileImpl ?? defaultExecFile;
    const { stdout } = await runExec(executable, resolvedArgs, {
      signal: ctx.signal,
      timeout: safeStorageTimeoutMs(ctx.receipt.bytes),
      windowsHide: true,
      env: buildMinimalCliEnv(ctx.env),
    });

    const receiptJson = customCliReceiptSchema.parse(JSON.parse(stdout));
    if (receiptJson.sha256.toLowerCase() !== ctx.receipt.sha256.toLowerCase()) {
      throw new Error("custom_cli receipt SHA-256 mismatch");
    }

    assertTransferAuthorized(ctx);
    return { provider: ctx.target.provider, name: ctx.deliveryName, verified: "remote" };
  },
};
