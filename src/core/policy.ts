import { resolveEffectiveSiteTier } from "@hansonhub/policy/site-tier";
import {
  evaluatePopups as evaluateSharedPopups,
  type PopupContextKind,
  type PopupPolicyDecision,
} from "@hansonhub/policy";
import { createHash } from "node:crypto";
import type { IPolicyEvaluator, IStateStore } from "../contracts/interfaces";
import { resolveControls, type Controls, type ResolvedControls } from "../contracts/controls";
import type { AgentSecretsPolicyDecision } from "../contracts/agent-secrets";
import { resolveEffectiveFilePolicy } from "../browser/file-policy";
import { isSilentTrackerOrigin } from "../browser/interceptor";
import { evaluatePolicyCascade } from "../contracts/policy-cascade";
import {
  isSsrfBlockedHostname,
  isLoopbackOriginsAllowed,
  parseCanonicalOrigin,
  parseWebSocketCanonicalOrigin,
} from "../contracts/schemas";
import type {
  ActionCategory,
  ActionRuleMap,
  InteractActionType,
  NetworkResourceType,
  OriginPolicyRecord,
  PolicyDecision,
} from "../contracts/types";

const ACTION_HASH_DOMAIN = "hansonhub:action:v1";

/** Built-in baseline defaults: read/wait/scroll auto, arbitrary JS evaluate ask, sensitive credential/account mutations hard-blocked. */
export const DEFAULT_GLOBAL_ACTION_RULES: Readonly<ActionRuleMap> = {
  read: "auto",
  wait: "auto",
  scroll: "auto",
  evaluate: "ask",
  password_change: "block",
  account_delete: "block",
};

/** Map an `InteractActionType` onto its policy `ActionCategory`. */
export function mapInteractActionToCategory(actionType: InteractActionType): ActionCategory {
  switch (actionType) {
    case "hover":
    case "copy":
      return "read";
    case "wheel":
      return "scroll";
    case "double_click":
    case "right_click":
    case "drag":
      return "click";
    case "evaluate":
      return "evaluate";
    case "paste":
    case "fill_form":
    case "request_form_input":
      return "fill";
    case "check":
    case "uncheck":
      return "select";
    case "upload_file":
      return "upload";
    case "capture_download":
    case "cleanup_staged_file":
    case "print_to_pdf":
      return "download";
    default:
      return actionType;
  }
}

type PolicyLookupResult =
  | {
      ok: true;
      origin: string;
      policy: OriginPolicyRecord | null;
      resolved?: ResolvedControls;
      grantKind: "explicit" | "scope" | "open_browsing" | "opt_out";
    }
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
    if (isSsrfBlockedHostname(parsed.hostname)) {
      return "SSRF_BLOCKED";
    }
    return "INVALID_URL";
  } catch {
    return "INVALID_URL";
  }
}

/**
 * Policy evaluator for HansOnHub.
 * Enforces SSRF hard-blocking, exact canonical origin matching, opt-out defaults vs Strict Mode
 * (retiring the legacy `all_non_protected` scope), profile modes (`locked` / `open_browsing` /
 * `isProtected`), and tiered `auto` / `ask` / `block` action rules across navigations, network
 * requests, and writes.
 */
export class PolicyEvaluator implements IPolicyEvaluator {
  private readonly store: IStateStore;

  constructor(store: IStateStore) {
    this.store = store;
  }

  /**
   * Parse and normalize an http/https URL or origin into its canonical `scheme://host[:port]` form.
   * Returns null for non-HTTP(S) schemes, embedded credentials, SSRF loopback/private hosts,
   * or malformed URLs.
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
   * trimmed selector, optional fill value / key press, and (when provided) exact pointer
   * coordinates, text fallback, or mouse button.
   *
   * When `target` is omitted or has no defined fields, the canonical payload matches the
   * legacy v1 shape byte-for-byte so existing hashes remain stable.
   */
  public hashActionTarget(
    actionType: InteractActionType,
    selector: string,
    value?: string,
    key?: string,
    target?: {
      x?: number;
      y?: number;
      toX?: number;
      toY?: number;
      toRef?: string;
      toSelector?: string;
      toText?: string;
      text?: string;
      button?: "left" | "right" | "middle";
      modifiers?: readonly string[];
      fields?: readonly unknown[];
      expression?: string;
      promptText?: string;
    }
  ): string {
    const payload: Record<string, unknown> = {
      domain: ACTION_HASH_DOMAIN,
      actionType,
      selector: selector.trim(),
      value: value ?? null,
      key: key ?? null,
    };
    if (target) {
      if (target.x !== undefined) payload.x = target.x;
      if (target.y !== undefined) payload.y = target.y;
      if (target.toX !== undefined) payload.toX = target.toX;
      if (target.toY !== undefined) payload.toY = target.toY;
      if (target.toRef !== undefined) payload.toRef = target.toRef;
      if (target.toSelector !== undefined) payload.toSelector = target.toSelector;
      if (target.toText !== undefined) payload.toText = target.toText;
      if (target.text !== undefined) payload.text = target.text;
      if (target.button !== undefined) payload.button = target.button;
      if (target.modifiers !== undefined && target.modifiers.length > 0) {
        payload.modifiers = [...target.modifiers];
      }
      if (target.fields !== undefined && target.fields.length > 0) {
        payload.fields = target.fields;
      }
      if (target.expression !== undefined) payload.expression = target.expression;
      if (target.promptText !== undefined) payload.promptText = target.promptText;
    }
    return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
  }

  /**
   * Resolve client, profile, canonical origin, and active read authorization.
   * Any missing entity, revoked client, SSRF/non-HTTP URL, or absent grant fails closed.
   */
  private resolveAuthorizedReadPolicy(
    clientId: string,
    profileId: string,
    targetUrl: string,
    options?: { allowWebSocket?: boolean; resource?: NetworkResourceType; parentUrl?: string }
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

    const controls = this.store.controls?.read().controls;
    if (controls?.clients?.[clientId]?.disabled === true) {
      return {
        ok: false,
        decision: {
          allowed: false,
          requiresApproval: false,
          reasonCode: "CLIENT_DISABLED",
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

    const resolved = controls && resolveControls(controls, { profileId: profile.id, profileProtected: profile.isProtected, origin, clientId });
    if (resolved && !resolved.read) {
      return {
        ok: false,
        decision: { allowed: false, requiresApproval: false, reasonCode: "READ_NOT_ALLOWED", policyId: null, origin },
      };
    }

    const globalDefaults = this.store.getDefaultActionRules();

    // Evaluate 5-level deny-wins policy cascade first; any locked parent `block` cannot be loosened.
    const cascadeRules = this.store.listPolicyCascadeRules?.({ activeOnly: true }) ?? [];
    if (cascadeRules.length > 0) {
      const readCascade = evaluatePolicyCascade(cascadeRules, {
        profileId: profile.id,
        origin,
        actionCategory: "read",
      });
      if (readCascade.lockedByRuleId !== null && readCascade.tier === "block") {
        return {
          ok: false,
          decision: {
            allowed: false,
            requiresApproval: false,
            reasonCode: "CASCADE_BLOCKED",
            policyId: readCascade.lockedByRuleId,
            origin,
          },
        };
      }
    }

    const policy = this.store.getActivePolicy(clientId, profileId, origin);
    if (policy) {
      const readBlockedByRule = policy.actionRules?.read === "block";
      if (!policy.readAllowed || readBlockedByRule) {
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
      return { ok: true, origin, policy, resolved, grantKind: "explicit" };
    }

    // Resolve subresources: in Opt-Out mode (strictMode === false), auto-allow non-tracker third-party
    // subresources whenever the parent document is authorized. In Strict Mode (including a site-level
    // strictMode: true override on the parent document), enforce explicit grants or companion presets only.
    const isStrictMode = resolved?.strictMode ?? false;
    let parentStrictMode = false;
    const isSubresource =
      options?.resource !== undefined &&
      options.resource !== "document" &&
      options.resource !== "sub_frame";
    if (options?.resource && options.parentUrl && !profile.isProtected && globalDefaults.read !== "block") {
      const parent = this.resolveAuthorizedReadPolicy(clientId, profileId, options.parentUrl);
      if (parent.ok) {
        if (options.resource !== "document") {
          parentStrictMode = parent.resolved?.strictMode ?? false;
        }
        if (!isStrictMode && !parentStrictMode && isSubresource && !isSilentTrackerOrigin(origin)) {
          return { ok: true, origin, policy: null, grantKind: "scope" };
        }
        if (parent.policy && parent.policy.origin === parent.origin &&
            this.store.hasCompanion?.(parent.policy, origin, options.resource)) {
          return { ok: true, origin, policy: null, grantKind: "scope" };
        }
      }
    }
    // A resource exception never authorizes document navigation, reading, or interaction.
    if (options?.resource && !profile.isProtected && globalDefaults.read !== "block" &&
        controls?.companions?.some(g=>g.clientId===clientId &&
          g.profileId===profileId && g.origin===origin && g.resources.some(r=>r===options.resource)) &&
        this.store.listPolicies({clientId,profileId,activeOnly:true}).some(p=>p.readAllowed)) {
      return {ok:true,origin,policy:null,grantKind:"scope"};
    }
    // Protected profiles never fall back to opt-out, client-wide, or open-browsing read access.
    if (profile.isProtected !== true && globalDefaults.read !== "block") {
      // Opt-out default (strictMode === false): sites are accessible unless explicitly denied,
      // locked by guardrails, parent document enforces strictMode, or read is disabled at this scope.
      if (resolved && !resolved.strictMode && !parentStrictMode) {
        return { ok: true, origin, policy: null, resolved, grantKind: "opt_out" };
      }

      // Legacy fallback when controls store is absent on open_browsing profiles.
      if (!resolved?.strictMode && !parentStrictMode && profile.browseMode === "open_browsing") {
        const profilePolicies = this.store.listPolicies({
          clientId,
          profileId: profile.id,
          activeOnly: true,
        });
        if (profilePolicies.some((item) => item.readAllowed)) {
          return { ok: true, origin, policy: null, grantKind: "open_browsing" };
        }
      }
    }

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

  public evaluateNavigation(clientId: string, profileId: string, targetUrl: string): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(clientId, profileId, targetUrl);
    if (!lookup.ok) {
      return lookup.decision;
    }

    const reasonCode =
      lookup.grantKind === "scope"
        ? "SCOPE_READ_ALLOW"
        : lookup.grantKind === "open_browsing"
          ? "OPEN_BROWSING_READ_ALLOW"
          : lookup.grantKind === "opt_out"
            ? "OPT_OUT_READ_ALLOW"
            : "ALLOWED";

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode,
      policyId: lookup.policy?.id ?? null,
      origin: lookup.origin,
    };
  }

  /**
   * Gate viewport screenshots against read authorization, per-site `actionRules.screenshot`,
   * and 5-level cascade rules so operators can allow reading a site while opting out of screenshots.
   */
  public evaluateScreenshot(clientId: string, profileId: string, currentUrl: string): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(clientId, profileId, currentUrl);
    if (!lookup.ok) {
      return lookup.decision;
    }

    if (lookup.policy?.actionRules?.screenshot === "block") {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "SCREENSHOT_BLOCKED",
        policyId: lookup.policy.id,
        origin: lookup.origin,
      };
    }

    const cascadeRules = this.store.listPolicyCascadeRules?.({ activeOnly: true }) ?? [];
    if (cascadeRules.length > 0) {
      const cascade = evaluatePolicyCascade(cascadeRules, {
        profileId,
        origin: lookup.origin,
        actionCategory: "screenshot",
      });
      if (cascade.tier === "block") {
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode: "SCREENSHOT_BLOCKED",
          policyId: cascade.lockedByRuleId ?? lookup.policy?.id ?? null,
          origin: lookup.origin,
        };
      }
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "ALLOWED",
      policyId: lookup.policy?.id ?? null,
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
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): PolicyDecision {
    const lookup = this.resolveAuthorizedReadPolicy(clientId, profileId, requestUrl, {
      allowWebSocket: resourceType === "websocket", resource:resourceType, parentUrl,
    });
    if (!lookup.ok) {
      return lookup.decision;
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "ALLOWED",
      policyId: lookup.policy?.id ?? null,
      origin: lookup.origin,
    };
  }

  /**
   * Determine whether a `(clientId, profileId)` session requires full Strict-Mode browser-layer
   * isolation (per-subresource interception, worker/ServiceWorker lockdown, WebSocket routing).
   * Normal Opt-Out browsing (`strictMode === false` on a non-protected profile) runs on unmodified
   * Chrome with Document-level navigation/SSRF checks and tool-layer Hub Controls.
   */
  public requiresStrictIsolation(clientId: string, profileId: string, origin?: string | null): boolean {
    const profile = this.store.getProfile(profileId);
    if (!profile || profile.isProtected === true) {
      return true;
    }
    const controls = this.store.controls?.read().controls;
    if (controls) {
      const resolved = resolveControls(controls, {
        profileId: profile.id,
        profileProtected: profile.isProtected,
        clientId,
        ...(origin ? { origin } : {}),
      });
      return resolved.strictMode === true;
    }
    // Legacy fallback when controls store is absent (unit tests without controls persistence).
    return profile.browseMode !== "open_browsing";
  }

  /**
   * Evaluate a page interaction against tiered `auto` / `ask` / `block` rules and,
   * when the effective tier is `ask`, atomically consume a matching single-use approval.
   */
  public evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
    actionCategory?: ActionCategory;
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
    const category = params.actionCategory ?? mapInteractActionToCategory(params.actionType);
    const globalDefaults = this.store.getDefaultActionRules();
    const popupMode = category === "dialog" ? this.evaluatePopups(params.clientId, params.profileId, origin).mode : null;
    if (popupMode === "block") {
      return { allowed: false, requiresApproval: false, reasonCode: "ACTION_BLOCKED", policyId: policy?.id ?? null, origin };
    }

    const cascadeRules = this.store.listPolicyCascadeRules?.({ activeOnly: true }) ?? [];
    const actionCascade = cascadeRules.length ? evaluatePolicyCascade(cascadeRules, {
      profileId: params.profileId, origin, actionCategory: category,
    }) : null;
    if (actionCascade?.tier === "block" && actionCascade.lockedByRuleId !== null) {
      return {
        allowed: false, requiresApproval: false, reasonCode: "CASCADE_BLOCKED",
        policyId: actionCascade.lockedByRuleId, origin,
      };
    }

    // Arbitrary JS `evaluate` requires explicit Advanced client enrollment regardless of Write=On.
    if (category === "evaluate" && this.store.controls) {
      const advancedClients = this.store.controls.read().controls.advanced ?? [];
      if (!advancedClients.includes(params.clientId)) {
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode: "ADVANCED_CLIENT_REQUIRED",
          policyId: policy?.id ?? null,
          origin,
        };
      }
    }

    // Scope-wide and open-browsing grants are read-only; opt-out mode enforces inherited Read/Write/Files/Submit&Delete toggles.
    if (!policy) {
      if (category === "password_change" || category === "account_delete" ||
          globalDefaults[category] === "block" || actionCascade?.tier === "block") {
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode: "ACTION_BLOCKED",
          policyId: null,
          origin,
        };
      }
      if ((category === "read" || category === "wait" || category === "scroll") && (globalDefaults[category] ?? "auto") === "auto") {
        return {
          allowed: true,
          requiresApproval: false,
          reasonCode: "ALLOWED",
          policyId: null,
          origin,
        };
      }
      if (lookup.grantKind === "opt_out" && lookup.resolved) {
        const resolved = lookup.resolved;
        const requireOptOutApproval = (policyId: string | null): PolicyDecision => {
          const approvalId = params.approvalId?.trim();
          if (!approvalId) {
            return { allowed: false, requiresApproval: true, reasonCode: "APPROVAL_REQUIRED", policyId, origin };
          }
          const consumed = this.store.consumeApproval({
            approvalId,
            clientId: params.clientId,
            profileId: params.profileId,
            origin,
            actionType: params.actionType,
            targetHash: params.targetHash,
          });
          return consumed
            ? { allowed: true, requiresApproval: false, reasonCode: "APPROVAL_CONSUMED", policyId, origin }
            : { allowed: false, requiresApproval: false, reasonCode: "APPROVAL_INVALID", policyId, origin };
        };
        const explicitAsk = popupMode === "ask" || globalDefaults[category] === "ask" || actionCascade?.tier === "ask";
        const askPolicyId = actionCascade?.tier === "ask" ? actionCascade.matchedRuleId : null;

        // Write=Off (e.g. a read-only client) always blocks mutating page actions; downloads & staged cleanup are governed by Files.
        if (
          !resolved.write &&
          category !== "read" &&
          category !== "wait" &&
          category !== "scroll" &&
          category !== "download"
        ) {
          return { allowed: false, requiresApproval: false, reasonCode: "WRITE_DISABLED", policyId: null, origin };
        }
        if (category === "upload" || category === "download") {
          if (!resolved.files) {
            return { allowed: false, requiresApproval: false, reasonCode: "FILES_DISABLED", policyId: null, origin };
          }
          if (explicitAsk) {
            return requireOptOutApproval(askPolicyId);
          }
          return { allowed: true, requiresApproval: false, reasonCode: "ALLOWED", policyId: null, origin };
        }
        if (category === "submit") {
          if (resolved.submitAndDelete && !explicitAsk) {
            return { allowed: true, requiresApproval: false, reasonCode: "ALLOWED", policyId: null, origin };
          }
          return requireOptOutApproval(askPolicyId);
        }
        // Arbitrary page JS `evaluate` defaults strictly to Ask unless explicitly overridden to Auto.
        if (category === "evaluate" && globalDefaults.evaluate !== "auto" && actionCascade?.tier !== "auto") {
          return requireOptOutApproval(askPolicyId);
        }
        // Honor explicit global or cascade "ask" overrides in opt-out mode (parity with packages/policy).
        if (explicitAsk) {
          return requireOptOutApproval(askPolicyId);
        }
        // Standard writes: click, fill, select, press, dialog
        return { allowed: true, requiresApproval: false, reasonCode: "ALLOWED", policyId: null, origin };
      }
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INTERACTION_DENIED",
        policyId: null,
        origin,
      };
    }

    // A scoped Write=Off (for example a read-only client) outranks an explicit site policy for mutating actions.
    // Downloads (capture_download / print_to_pdf) are governed by Files, not Write, matching opt-out & packages/policy.
    const scopedControls = lookup.resolved;

    if (
      scopedControls &&
      category !== "read" &&
      category !== "wait" &&
      category !== "scroll" &&
      category !== "download"
    ) {
      if (!scopedControls.write) {
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode: "WRITE_DISABLED",
          policyId: policy.id,
          origin,
        };
      }
    }

    const tier = resolveEffectiveSiteTier({
      policy, category, globalDefaults, cascadeTier: actionCascade?.tier,
      submitAndDelete: scopedControls?.submitAndDelete,
    });

    // A blocked site cannot be authorized by a file grant or a remembered approval.
    if (tier !== "block" && (category === "upload" || category === "download")) {
      const enabled = scopedControls?.files ?? resolveEffectiveFilePolicy({
        store: this.store, profileId: params.profileId, clientId: params.clientId, origin,
      }).enabled;
      if (!enabled) {
        return { allowed: false, requiresApproval: false, reasonCode: "FILES_DISABLED", policyId: policy.id, origin };
      }
    }

    switch (tier === "auto" && popupMode === "ask" ? "ask" : tier) {
      case "block":
        return {
          allowed: false,
          requiresApproval: false,
          reasonCode:
            category === "password_change" || category === "account_delete"
              ? "ACTION_BLOCKED"
              : "INTERACTION_DENIED",
          policyId: policy.id,
          origin,
        };

      case "auto":
        return {
          allowed: true,
          requiresApproval: false,
          reasonCode: "ALLOWED",
          policyId: policy.id,
          origin,
        };

      case "ask": {
        const approvalId = params.approvalId?.trim();
        // A remembered target only replaces Ask after all scope, intent and block checks.
        if (popupMode !== "ask" && !approvalId && policy.grantedBy!=="agent" && !this.store.getProfile(params.profileId)?.isProtected &&
            !["password_change","account_delete","submit"].includes(category) &&
            this.store.remembers?.(policy,origin,params.targetHash)) {
          return {allowed:true,requiresApproval:false,reasonCode:"ALLOWED",policyId:policy.id,origin};
        }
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

  /**
   * Evaluate the inherited 3-state `agentSecretsSignIn` policy (`block | ask | allow`)
   * across Global -> Device -> Profile -> Site -> Client (Principle 3).
   */
  public evaluateAgentSecretsSignIn(
    clientId: string,
    profileId: string,
    originInput: string
  ): AgentSecretsPolicyDecision {
    const origin = this.normalizeOrigin(originInput);
    if (!origin) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: classifyOriginRejection(originInput, false),
        origin: null,
      };
    }

    const client = this.store.getClient(clientId);
    if (!client) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_NOT_FOUND",
        origin,
      };
    }
    if (client.revokedAt !== null) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_REVOKED",
        origin,
      };
    }

    const controls = this.store.controls?.read().controls;
    if (controls?.clients?.[clientId]?.disabled === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_DISABLED",
        origin,
      };
    }

    const profile = this.store.getProfile(profileId);
    if (!profile) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_NOT_FOUND",
        origin,
      };
    }

    if (profile.isProtected === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_PROTECTED",
        origin,
      };
    }

    if (this.store.getPaused?.() === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "NODES_PAUSED",
        origin,
      };
    }

    const resolved = controls
      ? resolveControls(controls, { profileId: profile.id, origin, clientId })
      : null;
    const mode = resolved?.agentSecretsSignIn ?? "ask";

    if (mode === "block") {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "AGENT_SECRETS_BLOCKED",
        origin,
      };
    }
    if (mode === "ask") {
      return {
        mode: "ask",
        allowed: false,
        requiresApproval: true,
        reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
        origin,
      };
    }
    return {
      mode: "allow",
      allowed: true,
      requiresApproval: false,
      reasonCode: "ALLOWED",
      origin,
    };
  }

  /**
   * Evaluate the inherited 3-state `agentPayments` policy (`block | ask | allow`).
   * Defaults to `ask`. Even under `allow`, blind fill never exposes PAN/CVV and never clicks Pay.
   */
  public evaluateAgentPayments(
    clientId: string,
    profileId: string,
    originInput: string
  ): AgentSecretsPolicyDecision {
    const origin = this.normalizeOrigin(originInput);
    if (!origin || !origin.startsWith("https://")) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: origin ? "HTTPS_REQUIRED" : classifyOriginRejection(originInput, false),
        origin: origin ?? null,
      };
    }

    const client = this.store.getClient(clientId);
    if (!client) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_NOT_FOUND",
        origin,
      };
    }
    if (client.revokedAt !== null) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_REVOKED",
        origin,
      };
    }

    const controls = this.store.controls?.read().controls;
    if (controls?.clients?.[clientId]?.disabled === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_DISABLED",
        origin,
      };
    }

    const profile = this.store.getProfile(profileId);
    if (!profile) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_NOT_FOUND",
        origin,
      };
    }

    if (profile.isProtected === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_PROTECTED",
        origin,
      };
    }

    if (this.store.getPaused?.() === true) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "NODES_PAUSED",
        origin,
      };
    }

    const resolved = controls
      ? resolveControls(controls, { profileId: profile.id, origin, clientId })
      : null;
    const mode = resolved?.agentPayments ?? "ask";

    if (mode === "block") {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "AGENT_PAYMENTS_BLOCKED",
        origin,
      };
    }

    if (mode === "allow") {
      return {
        mode: "allow",
        allowed: true,
        requiresApproval: false,
        reasonCode: "ALLOWED",
        origin,
      };
    }

    return {
      mode: "ask",
      allowed: false,
      requiresApproval: true,
      reasonCode: "PAYMENT_APPROVAL_REQUIRED",
      origin,
    };
  }

  /**
   * Evaluate the inherited 4-state `popups` policy (`auto | allow | ask | block`)
   * via the single authoritative `@hansonhub/policy` resolver.
   */
  public evaluatePopups(
    clientId: string,
    profileId: string,
    originInput: string,
    options?: { popupContext?: PopupContextKind; allowLoopback?: boolean }
  ): PopupPolicyDecision {
    const client = this.store.getClient(clientId);
    if (!client) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "CLIENT_NOT_FOUND",
        origin: this.normalizeOrigin(originInput),
        winningScope: "client",
        explanation: "Access is blocked because this client was not found.",
        conflict: null,
      };
    }

    const profile = this.store.getProfile(profileId);
    if (!profile) {
      return {
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_NOT_FOUND",
        origin: this.normalizeOrigin(originInput),
        winningScope: "profile",
        explanation: "Access is blocked because this profile was not found.",
        conflict: null,
      };
    }

    const controls: Controls = this.store.controls?.read().controls ?? {
      hub: {},
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
    };
    const origin = this.normalizeOrigin(originInput);
    const sitePolicy = origin ? this.store.getActivePolicy(clientId, profile.id, origin) : null;
    const result = evaluateSharedPopups({
      controls,
      target: { clientId, profileId: profile.id, origin: origin ?? originInput },
      popupContext: options?.popupContext,
      globalPaused: this.store.getPaused?.() === true,
      clientRevoked: client.revokedAt !== null,
      profileProtected: profile.isProtected === true,
      allowLoopback: options?.allowLoopback ?? isLoopbackOriginsAllowed(),
      sitePolicy,
    });
    return {
      mode: result.mode,
      allowed: result.allowed,
      requiresApproval: result.requiresApproval,
      reasonCode: result.reasonCode,
      origin: result.origin,
      winningScope: result.winningScope,
      explanation: result.explanation,
      conflict: result.conflict,
    };
  }
}
