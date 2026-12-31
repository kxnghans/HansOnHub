import { z } from "zod";
import { SafeIdentifierSchema } from "./schemas";

/**
 * Step 4: Secure missing-field handoff ("Complete form" Portal notification).
 * Hybrid RSA-OAEP-256 + A256GCM compact JWE envelope with strict binding to
 * (requestId, profileId, tabId, origin, field refs, operatorId, nonce).
 * Fill-only: never implies form submission. Post-fill fields are marked with
 * data-hansonhub-secret-field="1" so agent reads/screenshots redact them.
 */

export const FormInputFieldSpecSchema = z.object({
  ref: z.string().trim().min(1).max(128),
  label: z.string().trim().min(1).max(120).optional(),
  inputType: z.enum(["text", "password", "email", "tel", "number", "date"]).optional(),
  required: z.boolean().optional(),
});

export type FormInputFieldSpec = z.infer<typeof FormInputFieldSpecSchema>;

export const FormInputRequestSchema = z.object({
  requestId: z.string().uuid(),
  profileId: SafeIdentifierSchema,
  tabId: SafeIdentifierSchema,
  origin: z.string().url(),
  fields: z.array(FormInputFieldSpecSchema).min(1).max(12),
  nonce: z.string().min(16).max(128),
  operatorId: z.string().min(1).max(128).optional(),
  fillOnly: z.literal(true).default(true),
  createdAt: z.string().min(1),
  expiresAt: z.string().min(1),
});

export type FormInputRequest = z.infer<typeof FormInputRequestSchema>;

export const FormInputJweEnvelopeSchema = z.object({
  alg: z.literal("RSA-OAEP-256"),
  enc: z.literal("A256GCM"),
  encryptedKey: z.string().min(1),
  iv: z.string().min(1),
  ciphertext: z.string().min(1),
  aad: z.string().min(1),
});

export type FormInputJweEnvelope = z.infer<typeof FormInputJweEnvelopeSchema>;

export interface FormInputAadBinding {
  requestId: string;
  profileId: string;
  tabId: string;
  origin: string;
  fieldRefs: string[];
  operatorId: string;
  nonce: string;
  fillOnly: true;
}

export function buildFormInputAad(binding: FormInputAadBinding): string {
  return JSON.stringify({
    requestId: binding.requestId,
    profileId: binding.profileId,
    tabId: binding.tabId,
    origin: binding.origin,
    fieldRefs: [...binding.fieldRefs].sort(),
    operatorId: binding.operatorId,
    nonce: binding.nonce,
    fillOnly: true,
  });
}
