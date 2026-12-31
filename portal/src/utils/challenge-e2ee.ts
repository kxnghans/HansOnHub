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
