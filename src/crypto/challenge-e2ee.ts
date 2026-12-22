import { createHash } from "node:crypto";
import { CompactEncrypt, compactDecrypt, importJWK } from "jose";

/**
 * Ephemeral per-daemon WebCrypto RSA-OAEP (SHA-256) end-to-end encryption helper.
 * Allows hosted Portal browsers to encrypt typed one-time codes or raw passwords
 * directly to the local daemon so neither Cloudflare Relay nor Supabase sees plaintext.
 */

const MAX_PLAINTEXT_BYTES = 190;
const MAX_BOUND_PLAINTEXT_BYTES = 1_024;
const DEFAULT_BOUND_TTL_MS = 60_000;
const TAKEOVER_INPUT_JWE_TYP = "hansonhub-takeover-input-v1";
const RSA_PARAMS: RsaHashedKeyGenParams = {
  name: "RSA-OAEP",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
};

export type ChallengePublicJwk = JsonWebKey & { kid?: string };

export interface ChallengePayloadBinding {
  profileId: string;
  sessionId?: string;
  ttlMs?: number;
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const full = mod === 0 ? padded : padded + "=".repeat(4 - mod);
  const raw = Buffer.from(full, "base64");
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  out.set(raw);
  return out;
}

function computePublicKeyId(jwk: JsonWebKey): string {
  const canonical = JSON.stringify({ kty: jwk.kty, n: jwk.n, e: jwk.e });
  return createHash("sha256").update(canonical).digest("base64url").slice(0, 16);
}

/** Encrypt a short sensitive string (<= 190 UTF-8 bytes) to a daemon's ephemeral RSA-OAEP JWK. */
export async function encryptWithChallengePublicKey(
  publicKeyJwk: JsonWebKey,
  plaintext: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(plaintext);
  if (bytes.length === 0 || bytes.length > MAX_PLAINTEXT_BYTES) {
    throw new Error("Sensitive payload size out of bounds for E2EE envelope");
  }
  const key = await crypto.subtle.importKey(
    "jwk",
    publicKeyJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const encrypted = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, bytes);
  return toBase64Url(new Uint8Array(encrypted));
}

/**
 * Encrypt a sensitive takeover input as a compact JWE (`RSA-OAEP-256` + `A256GCM`) bound to
 * the target `profileId`, optional `sessionId`, key ID (`kid`), and short expiry window so
 * ciphertexts cannot be replayed across profiles, sessions, or after expiration.
 */
export async function encryptBoundChallengePayload(
  publicKeyJwk: ChallengePublicJwk,
  plaintext: string,
  binding: ChallengePayloadBinding,
): Promise<string> {
  const bytes = new TextEncoder().encode(plaintext);
  if (bytes.length === 0 || bytes.length > MAX_BOUND_PLAINTEXT_BYTES) {
    throw new Error("Sensitive payload size out of bounds for bound E2EE envelope");
  }
  const ttlMs = Math.max(1_000, Math.min(5 * 60_000, Math.round(binding.ttlMs ?? DEFAULT_BOUND_TTL_MS)));
  const kid = publicKeyJwk.kid ?? computePublicKeyId(publicKeyJwk);
  const key = await importJWK(publicKeyJwk, "RSA-OAEP-256");
  const envelope = JSON.stringify({
    payload: plaintext,
    profileId: binding.profileId,
    ...(binding.sessionId ? { sessionId: binding.sessionId } : {}),
    exp: Date.now() + ttlMs,
  });
  return new CompactEncrypt(new TextEncoder().encode(envelope))
    .setProtectedHeader({
      alg: "RSA-OAEP-256",
      enc: "A256GCM",
      typ: TAKEOVER_INPUT_JWE_TYP,
      kid,
    })
    .encrypt(key);
}

export class ChallengeE2eeBox {
  private keyPairPromise: Promise<{ privateKey: CryptoKey; publicJwk: ChallengePublicJwk; keyId: string }> | null = null;

  private ensureKeyPair(): Promise<{ privateKey: CryptoKey; publicJwk: ChallengePublicJwk; keyId: string }> {
    if (!this.keyPairPromise) {
      this.keyPairPromise = (async () => {
        const pair = await crypto.subtle.generateKey(RSA_PARAMS, true, ["encrypt", "decrypt"]);
        const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
        const keyId = computePublicKeyId(exported);
        const publicJwk: ChallengePublicJwk = {
          kty: exported.kty,
          n: exported.n,
          e: exported.e,
          alg: "RSA-OAEP-256",
          ext: true,
          key_ops: ["encrypt"],
          kid: keyId,
        };
        return { privateKey: pair.privateKey, publicJwk, keyId };
      })();
    }
    return this.keyPairPromise;
  }

  /** Export the daemon's current ephemeral public JWK (safe to advertise over Relay). */
  public async getPublicKeyJwk(): Promise<ChallengePublicJwk> {
    const { publicJwk } = await this.ensureKeyPair();
    return publicJwk;
  }

  /** Return the stable SHA-256 thumbprint prefix for the active ephemeral key pair. */
  public async getKeyId(): Promise<string> {
    const { keyId } = await this.ensureKeyPair();
    return keyId;
  }

  /** Rotate the ephemeral RSA-OAEP key pair, invalidating all previously sealed envelopes. */
  public async rotateKeyPair(): Promise<ChallengePublicJwk> {
    this.keyPairPromise = null;
    return this.getPublicKeyJwk();
  }

  /** Only the dedicated one-time vault enrollment uses this labeled JWE path. */
  public async decryptVaultSetup(sealed: string): Promise<string | null> {
    try {
      const { privateKey } = await this.ensureKeyPair();
      const result = await compactDecrypt(sealed, privateKey, {
        keyManagementAlgorithms: ["RSA-OAEP-256"],
        contentEncryptionAlgorithms: ["A256GCM"],
      });
      if (result.protectedHeader.typ !== "hansonhub-vault-setup-v1" || result.plaintext.length > 16000) return null;
      return new TextDecoder("utf-8", { fatal: true }).decode(result.plaintext);
    } catch {
      return null;
    }
  }

  /**
   * Decrypt and verify a bound takeover-input compact JWE (`hansonhub-takeover-input-v1`).
   * Rejects key mismatches, profile/session mismatches, expired envelopes, and tampered payloads.
   */
  public async decryptBoundChallengePayload(
    sealed: string,
    expected: { profileId: string; sessionId?: string; nowMs?: number },
  ): Promise<string | null> {
    const trimmed = sealed.trim();
    if (!trimmed || trimmed.length > 4_096) {
      return null;
    }
    try {
      const { privateKey, keyId } = await this.ensureKeyPair();
      const result = await compactDecrypt(trimmed, privateKey, {
        keyManagementAlgorithms: ["RSA-OAEP-256"],
        contentEncryptionAlgorithms: ["A256GCM"],
      });
      if (result.protectedHeader.typ !== TAKEOVER_INPUT_JWE_TYP) {
        return null;
      }
      if (result.protectedHeader.kid && result.protectedHeader.kid !== keyId) {
        return null;
      }
      if (result.plaintext.length === 0 || result.plaintext.length > 2_048) {
        return null;
      }
      const decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(result.plaintext)) as {
        payload?: unknown;
        profileId?: unknown;
        sessionId?: unknown;
        exp?: unknown;
      };
      if (typeof decoded.payload !== "string" || decoded.payload.length === 0) {
        return null;
      }
      if (new TextEncoder().encode(decoded.payload).length > MAX_BOUND_PLAINTEXT_BYTES) {
        return null;
      }
      if (decoded.profileId !== expected.profileId) {
        return null;
      }
      if (expected.sessionId && decoded.sessionId !== expected.sessionId) {
        return null;
      }
      const now = expected.nowMs ?? Date.now();
      if (typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp) || decoded.exp < now) {
        return null;
      }
      return decoded.payload;
    } catch {
      return null;
    }
  }

  /** Decrypt an RSA-OAEP base64url envelope locally inside the daemon; returns null on tamper/failure. */
  public async decrypt(ciphertextB64Url: string): Promise<string | null> {
    const trimmed = ciphertextB64Url.trim();
    if (!trimmed || trimmed.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
      return null;
    }
    try {
      const { privateKey } = await this.ensureKeyPair();
      const cipherBytes = fromBase64Url(trimmed);
      const plainBuffer = await crypto.subtle.decrypt(
        { name: "RSA-OAEP" },
        privateKey,
        cipherBytes,
      );
      const plainBytes = new Uint8Array(plainBuffer);
      if (plainBytes.length === 0 || plainBytes.length > MAX_PLAINTEXT_BYTES) {
        return null;
      }
      return new TextDecoder().decode(plainBytes);
    } catch {
      return null;
    }
  }
}
