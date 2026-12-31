/**
 * Browser-side WebCrypto RSA-OAEP helper for encrypting typed challenge inputs
 * (OTP codes or passwords) to the local node's ephemeral public key before Relay transit.
 */

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Returns a base64url ciphertext when WebCrypto and a node public key are available, else null. */
export async function encryptChallengeSecret(
  publicKeyJwk: JsonWebKey | undefined,
  plaintext: string,
): Promise<string | null> {
  if (!publicKeyJwk || typeof globalThis.crypto?.subtle?.importKey !== "function") {
    return null;
  }
  const encoded = new Uint8Array(new TextEncoder().encode(plaintext));
  if (encoded.length === 0 || encoded.length > 190) {
    return null;
  }
  try {
    const key = await globalThis.crypto.subtle.importKey(
      "jwk",
      publicKeyJwk,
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

export interface FormInputJwePayload {
  alg: "RSA-OAEP-256";
  enc: "A256GCM";
  encryptedKey: string;
  iv: string;
  ciphertext: string;
  aad: string;
}

/**
 * Encrypt operator-entered missing form fields using hybrid RSA-OAEP-256 + A256GCM JWE
 * bound via AAD to (requestId, profileId, tabId, origin, fieldRefs, operatorId, nonce).
 */
export async function encryptFormInputJwe(
  publicKeyJwk: JsonWebKey | undefined,
  fieldValues: Record<string, string>,
  aadJson: string,
): Promise<FormInputJwePayload | null> {
  if (!publicKeyJwk || typeof globalThis.crypto?.subtle?.importKey !== "function") {
    return null;
  }
  try {
    const rsaKey = await globalThis.crypto.subtle.importKey(
      "jwk",
      publicKeyJwk,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["encrypt"],
    );
    const cek = (await globalThis.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt"],
    )) as CryptoKey;
    const rawCek = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", cek));
    const encryptedKeyBuf = await globalThis.crypto.subtle.encrypt(
      { name: "RSA-OAEP" },
      rsaKey,
      rawCek,
    );
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const aadBytes = new Uint8Array(new TextEncoder().encode(aadJson));
    const plaintextBytes = new Uint8Array(new TextEncoder().encode(JSON.stringify(fieldValues)));
    const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: new Uint8Array(iv), additionalData: aadBytes },
      cek,
      plaintextBytes,
    );
    return {
      alg: "RSA-OAEP-256",
      enc: "A256GCM",
      encryptedKey: bytesToBase64Url(new Uint8Array(encryptedKeyBuf)),
      iv: bytesToBase64Url(iv),
      ciphertext: bytesToBase64Url(new Uint8Array(ciphertextBuf)),
      aad: bytesToBase64Url(aadBytes),
    };
  } catch {
    return null;
  }
}
