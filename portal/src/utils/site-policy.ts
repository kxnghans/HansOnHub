import type { PermissionTier, PortalSnapshot } from "../types";
import type { Scope } from "./access";
import { getActiveHubClients, normalizeSiteOriginInput } from "./workspace";
import { matchesPolicyOrigin } from "./origin-scope";
export const writeActions = ["click", "fill", "select", "press", "submit", "dialog"];
export const fileActions = ["upload", "download"];
export function siteRules(write: boolean, files: boolean) {
  const rules: Record<string, PermissionTier> = {};
  for (const key of [...(write ? [] : writeActions), ...(files ? [] : fileActions)]) rules[key] = "block";
  return rules;
}
type Inventory = Pick<PortalSnapshot, "profiles" | "nodes" | "clients" | "policies">;

// A link is only a suggestion. Bind it to one visible connection and a canonical
// HTTPS origin, never a URL containing a path, credentials or OAuth parameters.
export function resolveSiteReview(snapshot: Inventory, payload: string) {
  try {
    const args: unknown = JSON.parse(payload);
    if (!Array.isArray(args) || args.length !== 4 || args.some((v) => typeof v !== "string" || !v)) return;
    const [node, profile, client, site] = args as string[];
    if (!node || !profile || !client || !site || node.includes("::") || profile.includes("::")) return;
    const parsed = normalizeSiteOriginInput(site);
    if (!site.startsWith("https://") || !parsed.ok || parsed.isWildcard || parsed.origin !== site) return;
    const { targets } = reviewSite(snapshot, { level: "profile", node, profile }, site);
    if (targets.some((t) => t.clientId === client)) return { key: node + "::" + profile, client, site };
  } catch {
    return;
  }
}

// New grants must never replace a narrower restriction or shadow an existing wildcard.
export function reviewSite(
  snapshot: Inventory,
  scope: Scope,
  origin: string
) {
  const profiles = snapshot.profiles.filter(
    (p) =>
      (scope.level === "hub" || p.nodeId === scope.node) &&
      (scope.level !== "profile" || p.id === scope.profile)
  );
  const targets = profiles
    .filter((p): p is typeof p & { nodeId: string } =>
      p.isProtected === false && !!p.nodeId && snapshot.nodes.some((n) => n.id === p.nodeId))
    .flatMap((p) =>
      getActiveHubClients(snapshot.clients, p.nodeId)
        .filter(
          (c) =>
            c.nodeId === p.nodeId &&
            !snapshot.policies.some(
              (r) =>
                r.nodeId === p.nodeId &&
                r.profileId === p.id &&
                r.clientId === c.id &&
                !r.revokedAt &&
                (matchesPolicyOrigin(r.origin, origin) || matchesPolicyOrigin(origin, r.origin))
            )
        )
        .map((c) => ({
          nodeId: p.nodeId,
          profileId: p.id,
          clientId: c.id,
          label: snapshot.nodes.find((n) => n.id === p.nodeId)?.name + " · " + p.name + " · " + c.name,
        }))
    );
  return {
    targets,
    unknownProtection: profiles.some((p) => p.isProtected === undefined),
    protectedCount: profiles.filter((p) => p.isProtected).length,
    offline: snapshot.nodes.filter((n) => n.status === "offline" && targets.some((t) => t.nodeId === n.id))
      .length,
  };
}
