import { CompactEncrypt, importJWK } from "jose";
import type { VaultSetupMessage, VaultSetupTicket } from "../../../src/contracts/vault-setup";
import { VaultSetupTicketSchema } from "../../../src/contracts/vault-setup";

export function parseDeviceSetupCode(code: string): VaultSetupTicket {
  if (code.length > 2048) throw new Error("Invalid device setup code.");
  const ticket = VaultSetupTicketSchema.parse(JSON.parse(code));
  if (ticket.expiresAt <= Date.now()) throw new Error("Device setup code expired.");
  return ticket;
}

export function newVaultSetupChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sealVaultSetup(ticket: VaultSetupTicket, message: VaultSetupMessage): Promise<string> {
  if (ticket.expiresAt <= Date.now()) throw new Error("Device setup code expired.");
  const deviceKey = await importJWK(ticket.publicKey, "RSA-OAEP-256");
  return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(message)))
    .setProtectedHeader({ typ: "hansonhub-vault-setup-v1", alg: "RSA-OAEP-256", enc: "A256GCM" })
    .encrypt(deviceKey);
}
