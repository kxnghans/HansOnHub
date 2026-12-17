import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

const name = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const lookup = z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).max(24);
const executable = z.string().refine(value => path.isAbsolute(value) && !/\.(cmd|bat)$/i.test(value));
const transport = z.object({
  executable, args: z.array(z.string()).default([]),
  checks: z.array(z.object({ path: lookup, equals: z.union([z.boolean(), z.string()]) }).strict()).default([]),
  valuePath: lookup,
});
const provider = z.discriminatedUnion("kind", [
  transport.extend({ kind: z.literal("cli") }).strict(),
  transport.extend({
    kind: z.literal("mcp"), tool: z.string().min(1), input: z.record(z.string(), z.unknown()),
    valuePath: lookup.min(1),
  }).strict(),
]);
export type CredentialProvider = z.infer<typeof provider>;

const binding = z.object({
  profile: name, provider: name, username: z.string().min(1),
  passwordKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/),
});
const config = z.object({
  providers: z.record(name, provider),
  logins: z.array(z.discriminatedUnion("flow", [
    binding.extend({ flow: z.literal("google"), username: z.string().email() }).strict(),
    binding.extend({
      flow: z.literal("form"), loginUrl: z.string().url().startsWith("https://"),
      usernameSelector: z.string().min(1), passwordSelector: z.string().min(1), accountSelector: z.string().min(1),
    }).strict(),
  ])),
}).strict();

// Only local configuration selects a process, tool, arguments, reference and target.
// Remote callers cannot override these or ask the provider to enumerate credentials.
export function mappedAccount(home: string, profile: string, origin?: string) {
  try {
    const data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
    const matches = data.logins.filter(entry => entry.profile === profile &&
      (entry.flow === "google" ? !origin : new URL(entry.loginUrl).origin === origin));
    const entry = matches[0];
    if (!entry || matches.length !== 1 || !Object.hasOwn(data.providers, entry.provider)) return;
    const source = data.providers[entry.provider];
    if (source) return { ...entry, source };
  } catch {
    // Missing or invalid files disable brokered sign-in. Never print validation inputs.
  }
}

function select(data: unknown, steps: (string | number)[]): unknown {
  for (const step of steps) {
    if (step === "$json" && typeof data === "string") data = JSON.parse(data);
    else if (data && typeof data === "object" && Object.hasOwn(data, step))
      data = (data as Record<string, unknown>)[step];
    else return undefined;
  }
  return data;
}

export function decodeCredential(source: CredentialProvider, data: unknown, key: string) {
  try {
    for (const check of source.checks) {
      if (select(data, check.path) !== (check.equals === "$key" ? key : check.equals)) return;
    }
    const value = select(data, source.valuePath);
    if (typeof value === "string" && value.length <= 8192 && /^[^\r\n\0]+$/.test(value)) return value;
  } catch {
    // Malformed JSON, messages and approval prompts are never fallback credentials.
  }
}

async function callProvider(source: Extract<CredentialProvider, { kind: "mcp" }>, key: string) {
  const client = new Client({ name: "hansonhub-local-login", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: source.executable, args: source.args, stderr: "ignore",
    }), { timeout: 10000 });
    // Replace complete scalar values only. No code evaluation, shell or string interpolation.
    const args = JSON.parse(JSON.stringify(source.input), (_, v: unknown) => v === "$key" ? key : v);
    const result = await client.callTool({ name: source.tool, arguments: args }, undefined, { timeout: 15000 });
    if (!result.isError) return decodeCredential(source, result, key);
  } finally {
    await client.close().catch(() => {});
  }
}

export async function readCredential(source: CredentialProvider, key: string): Promise<string | undefined> {
  if (process.env.DEBUG || process.env.PWDEBUG) return;
  try {
    if (source.kind === "mcp") return await callProvider(source, key);
    const args = source.args.map(arg => arg === "$key" ? key : arg);
    const { stdout } = await promisify(execFile)(source.executable, args, {
      env: getDefaultEnvironment(), timeout: 10000, windowsHide: true, maxBuffer: 65536, shell: false,
    });
    return decodeCredential(source, stdout.replace(/\r?\n$/, ""), key);
  } catch {
    // Subprocess errors can contain stdout, stderr and tool results.
    return undefined;
  }
}
