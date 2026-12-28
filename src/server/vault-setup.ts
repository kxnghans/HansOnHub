import { randomBytes, timingSafeEqual } from "node:crypto";
import { HansonError } from "../contracts/index";
import {
  VaultSetupEnvelopeSchema, VaultSetupMessageSchema, VaultSetupTicketSchema,
  type VaultSetupMessage, type VaultSetupPurpose, type VaultSetupTicket,
} from "../contracts/vault-setup";
import { ChallengeE2eeBox } from "../crypto/challenge-e2ee";

type Apply = Exclude<VaultSetupMessage, { action: "check" }>;
const LIFETIME_MS = 5 * 60_000;

export class VaultSetupEnrollment {
  private state?: { box: ChallengeE2eeBox; ticket: VaultSetupTicket };
  private issuing = false;
  private generation = 0;
  constructor(private readonly nodeId: string, private readonly now = Date.now) {}

  async issue(purpose: VaultSetupPurpose): Promise<VaultSetupTicket> {
    if (this.issuing) throw new HansonError("VALIDATION_ERROR", "A setup code is already being created.");
    this.issuing = true;
    this.generation++;
    this.state = undefined;
    try {
      const box = new ChallengeE2eeBox();
      const { kty, n, e } = await box.getPublicKeyJwk();
      const ticket = VaultSetupTicketSchema.parse({
        version: 1, nodeId: this.nodeId, purpose,
        expiresAt: this.now() + LIFETIME_MS,
        secret: randomBytes(32).toString("base64url"),
        publicKey: { kty, n, e },
      });
      this.state = { box, ticket };
      return ticket;
    } finally {
      this.issuing = false;
    }
  }

  async receive(envelope: unknown, apply: (operation: Apply, current: () => boolean) => unknown | Promise<unknown>): Promise<Record<string, unknown> | null> {
    const pending = this.state;
    if (!pending || pending.ticket.expiresAt <= this.now()) {
      this.state = undefined;
      return null;
    }
    const outer = VaultSetupEnvelopeSchema.safeParse(envelope);
    if (!outer.success) return null;
    const plaintext = await pending.box.decryptVaultSetup(outer.data.sealed);
    if (!plaintext || this.state !== pending || pending.ticket.expiresAt <= this.now()) return null;
    let message: unknown;
    try { message = JSON.parse(plaintext); } catch { return null; }
    const parsed = VaultSetupMessageSchema.safeParse(message);
    if (!parsed.success) return null;
    const operation = parsed.data;
    if (operation.nodeId !== this.nodeId ||
      !timingSafeEqual(Buffer.from(operation.secret), Buffer.from(pending.ticket.secret))) return null;
    if (operation.action === "check") return { challenge: operation.challenge };
    if (operation.action !== pending.ticket.purpose) return null;
    // Consume before the operation can await any provider I/O. No retry or replay.
    this.state = undefined;
    const generation = this.generation;
    await apply(operation, () => generation === this.generation && this.now() < pending.ticket.expiresAt);
    return { complete: true, receipt: operation.receipt };
  }
}
