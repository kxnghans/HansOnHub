import type { Page } from "playwright-core";
import type { IPolicyEvaluator } from "../../contracts";
import {
  MAX_OPENER_CHAIN_DEPTH,
  type CdpTargetMetadata,
  type OwnedInterceptorHandle,
  type PageClassification,
} from "./constants-and-types";

export interface PageClassifierContext {
  readonly policy: IPolicyEvaluator;
  readonly externalBrowser: boolean;
  readonly ownedPages: Map<Page, OwnedInterceptorHandle>;
  readonly popupOwners: WeakMap<Page, OwnedInterceptorHandle>;
  readonly operatorPages: WeakSet<Page>;
  readonly trackedPopups: Set<Page>;
  readonly ownedTargetIds: Map<string, OwnedInterceptorHandle>;
  readonly popupTargetOwners: Map<string, OwnedInterceptorHandle>;
  readonly ownedFrameOwners: Map<string, OwnedInterceptorHandle>;
  readonly operatorTargetIds: Set<string>;
  readonly cdpDiscoveryAvailable: () => boolean;
  getPageTargetMetadata(page: Page): Promise<CdpTargetMetadata | null>;
  getTargetMetadataById(targetId: string): CdpTargetMetadata | undefined;
  registerPopupOwner(popup: Page, owner: OwnedInterceptorHandle): void;
  registerPopupTarget(
    popup: Page,
    owner: OwnedInterceptorHandle,
    targetId: string,
    mainFrameId?: string | null
  ): void;
  markOperatorPage(page: Page, targetId?: string): boolean;
}

/**
 * Match an HTTP `Referer` header against active agent tabs (and tracked agent popups).
 * Returns `"ambiguous"` if multiple distinct clients share the same origin/URL.
 */
export function matchRefererOwner(
  ctx: Pick<PageClassifierContext, "policy" | "ownedPages" | "trackedPopups" | "popupOwners">,
  referer: string
):
  | { kind: "matched"; owner: OwnedInterceptorHandle }
  | { kind: "ambiguous" }
  | { kind: "none" } {
  const refererOrigin = ctx.policy.normalizeOrigin(referer);
  const exactMatches: OwnedInterceptorHandle[] = [];
  const originMatches: OwnedInterceptorHandle[] = [];

  const checkCandidate = (candidatePage: Page, interceptor: OwnedInterceptorHandle): void => {
    const candidateUrl = candidatePage.url();
    if (candidateUrl === referer) {
      exactMatches.push(interceptor);
    } else if (refererOrigin && ctx.policy.normalizeOrigin(candidateUrl) === refererOrigin) {
      originMatches.push(interceptor);
    }
  };

  for (const [ownedPage, interceptor] of ctx.ownedPages.entries()) {
    checkCandidate(ownedPage, interceptor);
  }
  for (const popupPage of ctx.trackedPopups) {
    const popupInterceptor = ctx.popupOwners.get(popupPage);
    if (popupInterceptor) {
      checkCandidate(popupPage, popupInterceptor);
    }
  }

  const candidates = exactMatches.length > 0 ? exactMatches : originMatches;
  if (candidates.length === 0) {
    return { kind: "none" };
  }

  const distinctClientIds = new Set(candidates.map((item) => item.clientId));
  if (distinctClientIds.size > 1) {
    return { kind: "ambiguous" };
  }
  const singleOwner = candidates[0];
  return singleOwner ? { kind: "matched", owner: singleOwner } : { kind: "none" };
}

/**
 * Classify a page as an agent-owned tab/popup, a genuinely user-initiated operator tab,
 * or unknown (fail-closed) by combining direct ownership, DOM opener chains, browser-level
 * CDP `openerId`/`openerFrameId` chains, and `Referer` fallback matching.
 */
export async function classifyPage(
  ctx: PageClassifierContext,
  page: Page,
  referer: string | null
): Promise<PageClassification> {
  const direct = ctx.ownedPages.get(page);
  if (direct) {
    return { kind: "agent", owner: direct };
  }

  const popupOwner = ctx.popupOwners.get(page);
  if (popupOwner) {
    return { kind: "agent", owner: popupOwner };
  }

  if (ctx.operatorPages.has(page)) {
    return { kind: "operator" };
  }

  // 1. Walk Playwright DOM opener chain when `window.opener` is intact.
  let hasDomOpener = false;
  let domOpenerIsOperator = false;
  const visitedPages = new Set<Page>([page]);
  let domCursor = await page.opener().catch(() => null);
  for (let depth = 0; domCursor && depth < MAX_OPENER_CHAIN_DEPTH; depth += 1) {
    hasDomOpener = true;
    const openerOwner = ctx.ownedPages.get(domCursor) ?? ctx.popupOwners.get(domCursor);
    if (openerOwner) {
      ctx.registerPopupOwner(page, openerOwner);
      return { kind: "agent", owner: openerOwner };
    }
    if (ctx.operatorPages.has(domCursor)) {
      domOpenerIsOperator = true;
      break;
    }
    if (visitedPages.has(domCursor)) {
      break;
    }
    visitedPages.add(domCursor);
    domCursor = await domCursor.opener().catch(() => null);
  }

  // Re-check direct ownership in case an agent tab was registered during `page.opener()`.
  const postDomOwner = ctx.ownedPages.get(page) ?? ctx.popupOwners.get(page);
  if (postDomOwner) {
    return { kind: "agent", owner: postDomOwner };
  }

  // 2. Inspect browser-level CDP target metadata (`openerId` / `openerFrameId`).
  let meta: CdpTargetMetadata | null = null;
  let hasCdpOpener = false;
  let cdpOpenerIsOperator = false;

  if (ctx.cdpDiscoveryAvailable()) {
    meta = await ctx.getPageTargetMetadata(page);

    // Re-check direct ownership after async CDP lookup so newly created agent tabs cannot leak.
    const postCdpOwner = ctx.ownedPages.get(page) ?? ctx.popupOwners.get(page);
    if (postCdpOwner) {
      return { kind: "agent", owner: postCdpOwner };
    }

    if (meta) {
      const directTargetOwner =
        ctx.ownedTargetIds.get(meta.targetId) ?? ctx.popupTargetOwners.get(meta.targetId);
      if (directTargetOwner) {
        ctx.registerPopupOwner(page, directTargetOwner);
        return { kind: "agent", owner: directTargetOwner };
      }

      hasCdpOpener = Boolean(meta.openerId || meta.openerFrameId);
      const visitedTargets = new Set<string>([meta.targetId]);
      let currentOpenerId = meta.openerId;
      let currentOpenerFrameId = meta.openerFrameId;

      for (let depth = 0; depth < MAX_OPENER_CHAIN_DEPTH; depth += 1) {
        if (!currentOpenerId && !currentOpenerFrameId) {
          break;
        }

        if (currentOpenerId) {
          const targetOwner =
            ctx.ownedTargetIds.get(currentOpenerId) ??
            ctx.popupTargetOwners.get(currentOpenerId);
          if (targetOwner) {
            ctx.registerPopupOwner(page, targetOwner);
            ctx.registerPopupTarget(page, targetOwner, meta.targetId);
            return { kind: "agent", owner: targetOwner };
          }
          if (ctx.operatorTargetIds.has(currentOpenerId)) {
            cdpOpenerIsOperator = true;
            break;
          }
        }

        if (currentOpenerFrameId) {
          const frameOwner = ctx.ownedFrameOwners.get(currentOpenerFrameId);
          if (frameOwner) {
            ctx.registerPopupOwner(page, frameOwner);
            ctx.registerPopupTarget(page, frameOwner, meta.targetId);
            return { kind: "agent", owner: frameOwner };
          }
        }

        if (!currentOpenerId || visitedTargets.has(currentOpenerId)) {
          break;
        }
        visitedTargets.add(currentOpenerId);
        const parentMeta = ctx.getTargetMetadataById(currentOpenerId);
        currentOpenerId = parentMeta?.openerId;
        currentOpenerFrameId = parentMeta?.openerFrameId;
      }

      if (cdpOpenerIsOperator) {
        if (ctx.markOperatorPage(page, meta.targetId)) {
          return { kind: "operator" };
        }
        const racedOwner = ctx.ownedPages.get(page) ?? ctx.popupOwners.get(page);
        return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
      }
    }
  }

  // 3. Fallback `Referer` matching for `rel="noopener"` popups in managed profiles when CDP did
  //    not match an owner. Disabled on external everyday browsers so a personal tab visiting the
  //    same origin as an active agent can never be misattributed and closed.
  if (referer && !ctx.externalBrowser) {
    const refererMatch = matchRefererOwner(ctx, referer);
    if (refererMatch.kind === "ambiguous") {
      // Fail closed when multiple distinct clients share the same Referer origin/URL.
      return { kind: "unknown" };
    }
    if (refererMatch.kind === "matched") {
      ctx.registerPopupOwner(page, refererMatch.owner);
      if (meta?.targetId) {
        ctx.registerPopupTarget(page, refererMatch.owner, meta.targetId);
      }
      return { kind: "agent", owner: refererMatch.owner };
    }
  }

  // 4. Promote genuinely user-initiated manual tabs (verified via CDP to have no opener
  //    and no agent-matching Referer) or popups opened by known operator tabs.
  if (domOpenerIsOperator) {
    if (ctx.markOperatorPage(page, meta?.targetId)) {
      return { kind: "operator" };
    }
    const racedOwner = ctx.ownedPages.get(page) ?? ctx.popupOwners.get(page);
    return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
  }

  if (ctx.cdpDiscoveryAvailable() && meta !== null && !hasCdpOpener && !hasDomOpener) {
    if (ctx.markOperatorPage(page, meta.targetId)) {
      return { kind: "operator" };
    }
    const racedOwner = ctx.ownedPages.get(page) ?? ctx.popupOwners.get(page);
    return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
  }

  return { kind: "unknown" };
}
