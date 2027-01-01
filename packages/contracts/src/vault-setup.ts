import { z } from "zod";

const base64url = /^[A-Za-z0-9_-]+$/;
const ticketSecret = z.string().length(43).regex(base64url);
export const setupPurpose = z.enum(["connect", "bind", "unlock_bitwarden"]);

export const VaultSetupTicketSchema = z.object({
  version: z.literal(1),
  nodeId: z.string().min(1).max(128).regex(base64url),
  secret: ticketSecret,
  purpose: setupPurpose,
  expiresAt: z.number().int(),
  publicKey: z.object({
    kty: z.literal("RSA"),
    n: z.string().length(342).regex(base64url),
    e: z.literal("AQAB"),
  }).strict(),
}).strict();

export const VaultSetupEnvelopeSchema = z.object({
  sealed: z.string().max(24000).regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){4}$/),
}).strict();

export const VaultSetupBindingSchema = z.object({
  profileId: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  origin: z.string().max(320),
  vault: z.string().min(1).max(120),
  key: z.string().min(1).max(128),
  login: z.object({
    clientId: z.string().min(1).max(128),
    username: z.string().trim().min(1).max(160),
    approveSubmit: z.literal(true),
  }).strict().optional(),
}).strict();

// Remote setup targets official HTTPS Infisical Cloud regions (US / EU). Custom self-hosted
// endpoints remain a local-console/CLI operation so private hosts cannot be probed remotely.
const cloudInfisical = z.object({
  apiUrl: z.enum(["https://app.infisical.com", "https://eu.infisical.com"]).optional(),
  projectId: z.uuid(),
  environment: z.string().regex(/^[a-z0-9-]+$/).max(64),
  folder: z.string().startsWith("/").max(128).optional(),
});
export const VaultSetupConnectSchema = z.discriminatedUnion("authMode", [
  cloudInfisical.extend({
    authMode: z.literal("token"), token: z.string().min(8).max(4096),
  }).strict(),
  cloudInfisical.extend({
    authMode: z.literal("universal_auth"),
    clientId: z.string().min(8).max(512),
    clientSecret: z.string().min(8).max(4096),
  }).strict(),
]);

const addressed = z.object({ nodeId: VaultSetupTicketSchema.shape.nodeId, secret: ticketSecret });
export const VaultSetupMessageSchema = z.discriminatedUnion("action", [
  addressed.extend({ action: z.literal("check"), challenge: ticketSecret }).strict(),
  addressed.extend({ action: z.literal("unlock_bitwarden"), receipt: ticketSecret,
    input: z.object({ password: z.string().min(1).max(2048).refine(value => !value.includes("\0")) }).strict(),
  }).strict(),
  addressed.extend({ action: z.literal("connect"), receipt: ticketSecret, input: VaultSetupConnectSchema }).strict(),
  addressed.extend({ action: z.literal("bind"), receipt: ticketSecret, input: VaultSetupBindingSchema }).strict(),
]);

export type VaultSetupPurpose = z.infer<typeof setupPurpose>;
export type VaultSetupTicket = z.infer<typeof VaultSetupTicketSchema>;
export type VaultSetupMessage = z.infer<typeof VaultSetupMessageSchema>;

export const VaultPluginDecisionSchema = z.object({
  id: z.uuid(), decision: z.enum(["approve", "deny"]),
}).strict();

/** First-class explicit choice to operate without any external password vault. */
export const NoVaultSelectionSchema = z.literal("none");
export const VaultSelectionSchema = z.enum([
  "none",
  "bitwarden",
  "infisical",
  "1password",
  "keepassxc",
]);
export type VaultSelectionChoice = z.infer<typeof VaultSelectionSchema>;
