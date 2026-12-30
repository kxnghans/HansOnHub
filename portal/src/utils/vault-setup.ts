import { CompactEncrypt, importJWK } from "jose";
import type { VaultSetupMessage, VaultSetupPurpose, VaultSetupTicket } from "../../../src/contracts/vault-setup";
import { bytesToBase64Url } from "./challenge-e2ee";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENV_SLUG_RE = /^[a-z0-9-]+$/;
const VALID_PURPOSES = new Set<VaultSetupPurpose>(["connect", "bind", "unlock_bitwarden"]);
const CLOUD_INFISICAL_URLS = new Set(["https://app.infisical.com", "https://eu.infisical.com"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertExactKeys(obj: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new Error("Unexpected field in setup payload.");
  }
}

export function parseDeviceSetupCode(code: string): VaultSetupTicket {
  if (code.length > 2048) throw new Error("Invalid device setup code.");
  const raw: unknown = JSON.parse(code);
  if (!isPlainObject(raw)) throw new Error("Invalid device setup code.");
  assertExactKeys(raw, ["version", "nodeId", "secret", "purpose", "expiresAt", "publicKey"]);

  if (raw.version !== 1) throw new Error("Invalid device setup code version.");
  if (typeof raw.nodeId !== "string" || raw.nodeId.length < 1 || raw.nodeId.length > 128 || !BASE64URL_RE.test(raw.nodeId)) {
    throw new Error("Invalid nodeId.");
  }
  if (typeof raw.secret !== "string" || raw.secret.length !== 43 || !BASE64URL_RE.test(raw.secret)) {
    throw new Error("Invalid setup secret.");
  }
  if (typeof raw.purpose !== "string" || !VALID_PURPOSES.has(raw.purpose as VaultSetupPurpose)) {
    throw new Error("Invalid setup purpose.");
  }
  if (typeof raw.expiresAt !== "number" || !Number.isInteger(raw.expiresAt)) {
    throw new Error("Invalid expiration.");
  }
  if (!isPlainObject(raw.publicKey)) throw new Error("Invalid public key.");
  assertExactKeys(raw.publicKey, ["kty", "n", "e"]);
  if (
    raw.publicKey.kty !== "RSA" ||
    raw.publicKey.e !== "AQAB" ||
    typeof raw.publicKey.n !== "string" ||
    raw.publicKey.n.length !== 342 ||
    !BASE64URL_RE.test(raw.publicKey.n)
  ) {
    throw new Error("Invalid RSA public key.");
  }
  if (raw.expiresAt <= Date.now()) throw new Error("Device setup code expired.");

  return {
    version: 1,
    nodeId: raw.nodeId,
    secret: raw.secret,
    purpose: raw.purpose as VaultSetupPurpose,
    expiresAt: raw.expiresAt,
    publicKey: {
      kty: "RSA",
      n: raw.publicKey.n,
      e: "AQAB",
    },
  };
}

export function parseVaultSetupConnect(input: {
  apiUrl?: string;
  projectId: string;
  environment: string;
  folder?: string;
  authMode: "token" | "universal_auth";
  token?: string;
  clientId?: string;
  clientSecret?: string;
}): Extract<VaultSetupMessage, { action: "connect" }>["input"] {
  if (input.apiUrl !== undefined && !CLOUD_INFISICAL_URLS.has(input.apiUrl)) {
    throw new Error("Remote setup supports Infisical Cloud US or EU URLs.");
  }
  if (!UUID_RE.test(input.projectId)) throw new Error("Project ID must be a valid UUID.");
  if (!ENV_SLUG_RE.test(input.environment) || input.environment.length > 64) {
    throw new Error("Invalid environment slug.");
  }
  if (input.folder !== undefined && (!input.folder.startsWith("/") || input.folder.length > 128)) {
    throw new Error("Folder must start with /.");
  }
  const base = {
    ...(input.apiUrl ? { apiUrl: input.apiUrl as "https://app.infisical.com" | "https://eu.infisical.com" } : {}),
    projectId: input.projectId,
    environment: input.environment,
    ...(input.folder ? { folder: input.folder } : {}),
  };
  if (input.authMode === "token") {
    const token = input.token ?? "";
    if (token.length < 8 || token.length > 4096) throw new Error("Invalid token length.");
    return { ...base, authMode: "token", token };
  }
  const clientId = input.clientId ?? "";
  const clientSecret = input.clientSecret ?? "";
  if (clientId.length < 8 || clientId.length > 512 || clientSecret.length < 8 || clientSecret.length > 4096) {
    throw new Error("Invalid Universal Auth credentials.");
  }
  return { ...base, authMode: "universal_auth", clientId, clientSecret };
}

export function parseVaultSetupBinding(input: {
  profileId: string;
  origin: string;
  vault: string;
  key: string;
  login?: { clientId: string; username: string; approveSubmit: true };
}): Extract<VaultSetupMessage, { action: "bind" }>["input"] {
  if (!PROFILE_ID_RE.test(input.profileId)) throw new Error("Invalid profile ID.");
  if (input.origin.length > 320) throw new Error("Origin too long.");
  if (input.vault.length < 1 || input.vault.length > 120) throw new Error("Invalid vault.");
  if (input.key.length < 1 || input.key.length > 128) throw new Error("Invalid key.");
  if (input.login) {
    const username = input.login.username.trim();
    if (
      input.login.clientId.length < 1 ||
      input.login.clientId.length > 128 ||
      username.length < 1 ||
      username.length > 160 ||
      input.login.approveSubmit !== true
    ) {
      throw new Error("Invalid login binding details.");
    }
    return {
      profileId: input.profileId,
      origin: input.origin,
      vault: input.vault,
      key: input.key,
      login: { clientId: input.login.clientId, username, approveSubmit: true },
    };
  }
  return {
    profileId: input.profileId,
    origin: input.origin,
    vault: input.vault,
    key: input.key,
  };
}

export function newVaultSetupChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return bytesToBase64Url(bytes);
}

export async function sealVaultSetup(ticket: VaultSetupTicket, message: VaultSetupMessage): Promise<string> {
  if (ticket.expiresAt <= Date.now()) throw new Error("Device setup code expired.");
  const deviceKey = await importJWK(ticket.publicKey, "RSA-OAEP-256");
  return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(message)))
    .setProtectedHeader({ typ: "hansonhub-vault-setup-v1", alg: "RSA-OAEP-256", enc: "A256GCM" })
    .encrypt(deviceKey);
}
