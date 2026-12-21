import { compactDecrypt } from "jose";

/**
 * Ephemeral per-daemon WebCrypto RSA-OAEP (SHA-256) end-to-end encryption helper.
 * Allows hosted Portal browsers to encrypt typed one-time codes or raw passwords
 * directly to the local daemon so neither Cloudflare Relay nor Supabase sees plaintext.
 */

const MAX_PLAINTEXT_BYTES = 190;
const RSA_PARAMS: RsaHashedKeyGenParams = {
  name: "RSA-OAEP",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
};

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

export class ChallengeE2eeBox {
  private keyPairPromise: Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }> | null = null;

  private ensureKeyPair(): Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }> {
    if (!this.keyPairPromise) {
      this.keyPairPromise = (async () => {
        const pair = await crypto.subtle.generateKey(RSA_PARAMS, true, ["encrypt", "decrypt"]);
        const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
        const publicJwk: JsonWebKey = {
          kty: exported.kty,
          n: exported.n,
          e: exported.e,
          alg: "RSA-OAEP-256",
          ext: true,
          key_ops: ["encrypt"],
        };
        return { privateKey: pair.privateKey, publicJwk };
      })();
    }
    return this.keyPairPromise;
  }

  /** Export the daemon's current ephemeral public JWK (safe to advertise over Relay). */
  public async getPublicKeyJwk(): Promise<JsonWebKey> {
    const { publicJwk } = await this.ensureKeyPair();
    return publicJwk;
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
