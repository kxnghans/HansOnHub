import { bytesToBase64Url } from "../../utils/challenge-e2ee";

export interface TakeoverE2eeMeta {
  jwk?: JsonWebKey & { kid?: string };
  pem?: string;
  lockId?: string;
}

function isRsaJwk(value: unknown): value is JsonWebKey & { kid?: string } {
  if (!value || typeof value !== "object") return false;
  const jwk = value as JsonWebKey;
  return jwk.kty === "RSA" && typeof jwk.n === "string" && typeof jwk.e === "string";
}

export function extractTakeoverE2eeMeta(root: unknown): TakeoverE2eeMeta {
  const candidates: Array<Record<string, unknown>> = [];
  const pushObj = (v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      candidates.push(v as Record<string, unknown>);
    }
  };
  pushObj(root);
  for (let i = 0; i < candidates.length && candidates.length < 6; i += 1) {
    const obj = candidates[i]!;
    if (obj.frame) pushObj(obj.frame);
    if (obj.data) pushObj(obj.data);
  }
  const meta: TakeoverE2eeMeta = {};
  for (const obj of candidates) {
    if (!meta.jwk && isRsaJwk(obj.e2eePublicKey)) {
      meta.jwk = obj.e2eePublicKey;
    }
    const pemCandidate =
      typeof obj.publicKeyPem === "string"
        ? obj.publicKeyPem
        : typeof obj.encryptionPublicKeyPem === "string"
          ? obj.encryptionPublicKeyPem
          : undefined;
    if (!meta.pem && pemCandidate && pemCandidate.includes("BEGIN PUBLIC KEY")) {
      meta.pem = pemCandidate;
    }
    if (!meta.lockId && typeof obj.lockId === "string" && obj.lockId.trim()) {
      meta.lockId = obj.lockId.trim();
    }
  }
  return meta;
}

function spkiPemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function sealTakeoverText(
  plaintext: string,
  profileId: string,
  meta: TakeoverE2eeMeta | undefined,
  eventType: "type" | "paste" | "resolve_dialog" = "type",
): Promise<string | null> {
  if (!meta) return null;
  if (plaintext.length === 0) return null;
  const maxChars = eventType === "type" ? 1_024 : 32_768;
  if (plaintext.length > maxChars) return null;
  const encoded = new TextEncoder().encode(plaintext);
  if (eventType === "type" && encoded.length > 1_024) return null;
  const envelopePayload =
    eventType === "paste" || (eventType === "type" && plaintext.startsWith("{"))
      ? JSON.stringify({ type: eventType, text: plaintext }) : plaintext;
  if (meta.jwk) {
    try {
      const { CompactEncrypt, importJWK } = await import("jose");
      const key = await importJWK(meta.jwk, "RSA-OAEP-256");
      const envelope = JSON.stringify({
        payload: envelopePayload,
        profileId,
        ...(meta.lockId ? { sessionId: meta.lockId } : {}),
        exp: Date.now() + 60_000,
      });
      return await new CompactEncrypt(new TextEncoder().encode(envelope))
        .setProtectedHeader({
          alg: "RSA-OAEP-256",
          enc: "A256GCM",
          typ: "hansonhub-takeover-input-v1",
          ...(meta.jwk.kid ? { kid: meta.jwk.kid } : {}),
        })
        .encrypt(key);
    } catch {
      return null;
    }
  }
  if (meta.pem) {
    if (
      eventType === "type" &&
      typeof globalThis.crypto?.subtle?.importKey === "function" &&
      encoded.length <= 190
    ) {
      try {
        const key = await globalThis.crypto.subtle.importKey(
          "spki",
          spkiPemToArrayBuffer(meta.pem),
          { name: "RSA-OAEP", hash: "SHA-256" },
          false,
          ["encrypt"],
        );
        const encrypted = await globalThis.crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, encoded);
        return bytesToBase64Url(new Uint8Array(encrypted));
      } catch {
        return null;
      }
    }
    try {
      const { CompactEncrypt, importSPKI } = await import("jose");
      const key = await importSPKI(meta.pem, "RSA-OAEP-256");
      const envelope = JSON.stringify({
        payload: envelopePayload,
        profileId,
        ...(meta.lockId ? { sessionId: meta.lockId } : {}),
        exp: Date.now() + 60_000,
      });
      return await new CompactEncrypt(new TextEncoder().encode(envelope))
        .setProtectedHeader({
          alg: "RSA-OAEP-256",
          enc: "A256GCM",
          typ: "hansonhub-takeover-input-v1",
        })
        .encrypt(key);
    } catch {
      return null;
    }
  }
  return null;
}
