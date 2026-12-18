import { z } from "zod";
import type { InteractMode, PermissionTier } from "./types";

/**
 * Canonical Site Policy Rules Glossary.
 * Standardizes decisions on `allow | ask | block` while preserving backward-compatible
 * deserialization of legacy `auto` (-> `allow`), `approve` (-> `ask`), and `deny` (-> `block`).
 */
export const SITE_POLICY_DECISIONS = ["allow", "ask", "block"] as const;
export type SitePolicyDecision = (typeof SITE_POLICY_DECISIONS)[number];

export type LegacySitePolicyDecision =
  | SitePolicyDecision
  | "auto"
  | "approve"
  | "deny";

export function normalizeSitePolicyDecision(value: unknown): SitePolicyDecision | undefined {
  if (typeof value !== "string") return undefined;
  switch (value.trim().toLowerCase()) {
    case "allow":
    case "auto":
      return "allow";
    case "ask":
    case "approve":
      return "ask";
    case "block":
    case "deny":
      return "block";
    default:
      return undefined;
  }
}

export const SitePolicyDecisionSchema = z.preprocess(
  (value) => normalizeSitePolicyDecision(value) ?? value,
  z.enum(SITE_POLICY_DECISIONS),
);

/** Map canonical site policy decision back to legacy PermissionTier (`auto | ask | block`). */
export function toLegacyPermissionTier(decision: LegacySitePolicyDecision): PermissionTier {
  const normalized = normalizeSitePolicyDecision(decision);
  if (normalized === "allow") return "auto";
  if (normalized === "ask") return "ask";
  return "block";
}

/** Map legacy PermissionTier (`auto | ask | block`) to canonical SitePolicyDecision (`allow | ask | block`). */
export function fromLegacyPermissionTier(tier: PermissionTier): SitePolicyDecision {
  return tier === "auto" ? "allow" : tier;
}

/** Map canonical site policy decision to legacy InteractMode (`allow | approve | deny`). */
export function toLegacyInteractMode(decision: LegacySitePolicyDecision): InteractMode {
  const normalized = normalizeSitePolicyDecision(decision);
  if (normalized === "allow") return "allow";
  if (normalized === "ask") return "approve";
  return "deny";
}

export const SitePolicyRuleSchema = z
  .object({
    origin: z.string().min(1),
    read: SitePolicyDecisionSchema.optional(),
    write: SitePolicyDecisionSchema.optional(),
    files: SitePolicyDecisionSchema.optional(),
    submitAndDelete: SitePolicyDecisionSchema.optional(),
  })
  .strict();

export type SitePolicyRule = z.infer<typeof SitePolicyRuleSchema>;
