import { resolvePolicyControls, type PolicyControlKey } from "@hansonhub/policy";
import type { IStateStore } from "../contracts";

const deniedControls: Record<string, PolicyControlKey> = {
  FILES_DISABLED: "files",
  STAGING_DISABLED: "files",
  WRITE_DISABLED: "write",
  READ_NOT_ALLOWED: "read",
  ORIGIN_NOT_ALLOWED: "strictMode",
  AGENT_SECRETS_BLOCKED: "agentSecretsSignIn",
  AGENT_PAYMENTS_BLOCKED: "agentPayments",
};

/** Report only the relevant decision to the caller. Never serialize the controls document. */
export function explainPermissionDenial(
  store: IStateStore, clientId: string, profileId: string, origin: string | null, reasonCode: string,
) {
  const blocked = (winningScope: string, control: string, effectiveValue: boolean | string = "block") =>
    ({ reasonCode, winningScope, control, effectiveValue });
  switch (reasonCode) {
    case "CLIENT_DISABLED": return blocked("client", "disabled", true);
    case "CLIENT_REVOKED": return blocked("client", "revoked", true);
    case "ADVANCED_CLIENT_REQUIRED": return blocked("client", "advanced", false);
    case "NODES_PAUSED": return blocked("global", "paused", true);
    case "PROFILE_PROTECTED": return blocked("profile", "protected", true);
    case "CASCADE_BLOCKED": return blocked("cascade", "action");
    case "INTERACTION_DENIED": return blocked("site_policy", "interaction");
  }
  const key = deniedControls[reasonCode];
  if (!key || !store.controls) return undefined;
  const profile = store.getProfile(profileId);
  if (!profile) return undefined;
  if (key === "strictMode" && profile.isProtected) return blocked("profile", "protected", true);
  const { provenance } = resolvePolicyControls(store.controls.read().controls, {
    profileId: profile.id, profileProtected: profile.isProtected, clientId, origin: origin ?? undefined,
  });
  const { value, sourceScope } = provenance[key];
  if (key === "read" && value) return blocked("site_policy", "read", false);
  if (key === "strictMode" ? !value : value !== false && value !== "block") return undefined;
  return blocked(sourceScope, key, value);
}
