import { createHash } from "node:crypto";
import type { IPolicyEvaluator, IStateStore } from "../contracts/interfaces";
import { parseCanonicalOrigin, parseWebSocketCanonicalOrigin } from "../contracts/schemas";
import type {
  InteractActionType,
  NetworkResourceType,
  OriginPolicyRecord,
  PolicyDecision,
} from "../contracts/types";

const ACTION_HASH_DOMAIN = "hansonhub:action:v1";

type PolicyLookupResult =
  | { ok: true; origin: string; policy: OriginPolicyRecord }
  | { ok: false; decision: PolicyDecision };

/**
 * Classify why an input URL failed canonical origin normalization so callers and
 * audit logs receive a precise machine-readable reason code without leaking the URL.
 */
function classifyOriginRejection(urlOrOrigin: string, allowWebSocket = false): string {
  const trimmed = urlOrOrigin.trim();
  if (!trimmed) {
    return "INVALID_URL";
  }

  try {
    const parsed = new URL(trimmed);
    const validScheme =
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      (allowWebSocket && (parsed.protocol === "ws:" || parsed.protocol === "wss:"));
    if (!validScheme) {
      return "UNSUPPORTED_SCHEME";
    }
    if (parsed.username || parsed.password) {
      return "URL_CREDENTIALS_NOT_ALLOWED";
    }
    return "INVALID_URL";
  } catch {
    return "INVALID_URL";
  }
}

/**
 * Default-deny policy evaluator for HansOnHub.
 * Enforces exact canonical origin matching (scheme + host + normalized port) across
 * navigations, network requests (redirects, subframes, XHR/fetch, assets), and writes.
 */
export class PolicyEvaluator implements IPolicyEvaluator {
  private readonly store: IStateStore;

  constructor(store: IStateStore) {
    this.store = store;
  }

  /**
   * Parse and normalize an http/https URL or origin into its canonical `scheme://host[:port]` form.
   * Returns null for non-HTTP(S) schemes (file:, javascript:, data:, chrome:, about:, etc.),
   * embedded credentials, or malformed URLs.
   */
  public normalizeOrigin(urlOrOrigin: string): string | null {
    try {
      return parseCanonicalOrigin(urlOrOrigin);
    } catch {
      return null;
    }
  }

  /**
   * Compute a deterministic SHA-256 digest binding a write approval to the exact action,
   * trimmed selector, and optional fill value or key press.
   */
  public hashActionTarget(
    actionType: InteractActionType,
    selector: string,
    value?: string,
    key?: string
  ): string {
    const canonicalPayload = JSON.stringify({
      domain: ACTION_HASH_DOMAIN,
      actionType,
      selector: selector.trim(),
      value: value ?? null,
      key: key ?? null,
    });
    return createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
  }

  /**
   * Resolve client, profile, canonical origin, and active read-permitted policy.
   * Any missing entity, revoked client, non-HTTP scheme, or absent grant fails closed.
   */
  private resolveAuthorizedReadPolicy(
    clientId: string,
    profileId: string,
    targetUrl: string,
    options?: { allowWebSocket?: boolean }
  ): PolicyLookupResult {
    const allowWebSocket = options?.allowWebSocket === true;
    let origin: string | null = null;
    if (allowWebSocket) {
      try {
        origin = parseWebSocketCanonicalOrigin(targetUrl);
      } catch {
        origin = null;
      }
    } else {
      origin = this.normalizeOrigin(targetUrl);
    }

    if (!origin) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: classifyOriginRejection(targetUrl, allowWebSocket),
          policyId: null,
          origin: null,
        },
      };
    }

    const client = this.store.getClient(clientId);
    if (!client) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "CLIENT_NOT_FOUND",
          policyId: null,
          origin,
        },
      };
    }

    if (client.revokedAt !== null) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "CLIENT_REVOKED",
          policyId: null,
          origin,
        },
      };
    }

    const profile = this.store.getProfile(profileId);
    if (!profile) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "PROFILE_NOT_FOUND",
          policyId: null,
          origin,
        },
      };
    }

    const policy = this.store.getActivePolicy(clientId, profileId, origin);
    if (!policy) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "ORIGIN_NOT_ALLOWED",
          policyId: null,
          origin,
        },
      };
    }

    if (!policy.readAllowed) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "READ_NOT_ALLOWED",
          policyId: policy.id,
          origin,
        },
      };
    }

    return { ok: true, origin, policy };
  }

  public evaluateNavigation(clientId: string, profileId: string, targetUrl: string): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(clientId, profileId, targetUrl);
    if (!lookup.ok) {
      return lookup.decision;
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "ALLOWED",
      policyId: lookup.policy.id,
      origin: lookup.origin,
    };
  }

  /**
   * Default-deny gate for every browser network request (main document, redirects,
   * subframes, XHR/fetch, scripts, images, etc.) so unapproved origins receive zero hits.
   */
  public evaluateNetworkRequest(
    clientId: string,
    profileId: string,
    requestUrl: string,
    resourceType: NetworkResourceType
  ): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(clientId, profileId, requestUrl, {
      allowWebSocket: resourceType === "websocket",
    });
    if (!lookup.ok) {
      return lookup.decision;
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "ALLOWED",
      policyId: lookup.policy.id,
      origin: lookup.origin,
    };
  }

  /**
   * Evaluate a page interaction against the active origin policy and, when interactMode
   * is 'approve', atomically consume a matching single-use operator approval.
   */
  public evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
  }): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(
      params.clientId,
      params.profileId,
      params.currentUrl
    );
    if (!lookup.ok) {
      return lookup.decision;
    }

    const { origin, policy } = lookup;

    switch (policy.interactMode) {
      case "deny":
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode: "INTERACTION_DENIED",
          policyId: policy.id,
          origin,
        };

      case "allow":
        return {
          allowed: true,
          requiresApproval: false,
          reasonCode: "ALLOWED",
          policyId: policy.id,
          origin,
        };

      case "approve": {
        const approvalId = params.approvalId?.trim();
        if (!approvalId) {
          return {
            allowed: false,
            requiresApproval: true,
            reasonCode: "APPROVAL_REQUIRED",
            policyId: policy.id,
            origin,
          };
        }

        const consumed = this.store.consumeApproval({
          approvalId,
          clientId: params.clientId,
          profileId: params.profileId,
          origin,
          actionType: params.actionType,
          targetHash: params.targetHash,
        });

        if (!consumed) {
          return {
            allowed: false,
            requiresApproval: false,
            reasonCode: "APPROVAL_INVALID",
            policyId: policy.id,
            origin,
          };
        }

        return {
          allowed: true,
          requiresApproval: false,
          reasonCode: "APPROVAL_CONSUMED",
          policyId: policy.id,
          origin,
        };
      }
    }
  }
}
