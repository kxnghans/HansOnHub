import type { ElementHandle, Page, Frame } from "playwright-core";
import { HansonError, type ElementRefSummary } from "../contracts";
import { AGENT_OVERLAY_ATTR } from "./page/agent-visual-overlay";

export const MAX_SNAPSHOT_REFS = 100;
export const MAX_REFS_PER_LABEL = 5;
export const MAX_LIVE_REGION_REFS_PER_LABEL = 2;

const DOM_INTERACTIVE_SELECTOR =
  'a[href],button,input,textarea,select,details > summary:first-of-type,[aria-expanded][tabindex="0"],[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="row"],[role="listitem"],[role="gridcell"],[contenteditable="true"],[contenteditable=""]';

export const INTERACTIVE_REF_SELECTOR = DOM_INTERACTIVE_SELECTOR.split(",")
  .map((selector) => `${selector}:visible`).join(",");

const REF_ROW_SELECTOR = 'tr,li,[role="row"],[role="listitem"]';
export const REF_CONTEXT_SELECTOR =
  `${REF_ROW_SELECTOR},fieldset,dialog,[role="dialog"],[role="group"][aria-label]`;

const DOM_MAIN_ROW_SELECTOR =
  'main [tabindex="0"],[role="main"] [tabindex="0"],main [aria-label],[role="main"] [aria-label],main [data-test-id],[role="main"] [data-test-id]';

const MAIN_CLICKABLE_ROW_SELECTOR =
  'main [tabindex="0"]:visible,[role="main"] [tabindex="0"]:visible,main [aria-label]:visible,[role="main"] [aria-label]:visible,main [data-test-id]:visible,[role="main"] [data-test-id]:visible';

export interface PrioritizableRefCandidate {
  frameIndex: number;
  role: string;
  name: string;
  inMain: boolean;
  inViewport: boolean;
  isButtonLike: boolean;
  inLiveRegion?: boolean;
  matchesQuery?: boolean;
}

/**
 * Pure two-pass (with off-viewport / live-region tail) ref selector shared across all virtualized web apps.
 * - Pass 1: In-viewport non-live-region elements inside `main`/`[role="main"]`, content rows/links/inputs before buttons.
 * - Pass 2: Remaining in-viewport non-live-region chrome/header/sidebar elements and other allowed frames.
 * - Pass 3: Off-viewport elements, followed by transient ARIA live-region / toast / passive alert controls
 *   only if budget remains below `maxRefs`.
 * Enforces a per-frame repetition cap (`maxPerLabel`, tightened to `MAX_LIVE_REGION_REFS_PER_LABEL`
 * for live-region items) so repeated row action buttons, ephemeral toast buttons, and repeated alert
 * banners never starve primary rows or links.
 */
export function selectPrioritizedRefCandidates<T extends PrioritizableRefCandidate>(
  candidates: readonly T[],
  maxRefs: number = MAX_SNAPSHOT_REFS,
  maxPerLabel: number = MAX_REFS_PER_LABEL,
): T[] {
  const pass0Query: T[] = [];
  const pass1Content: T[] = [];
  const pass1Buttons: T[] = [];
  const pass2Chrome: T[] = [];
  const pass3Offscreen: T[] = [];
  const pass3LiveRegion: T[] = [];

  for (const item of candidates) {
    if (item.matchesQuery) {
      pass0Query.push(item);
    } else if (item.inLiveRegion) {
      pass3LiveRegion.push(item);
    } else if (item.inMain && item.inViewport) {
      if (item.isButtonLike) pass1Buttons.push(item);
      else pass1Content.push(item);
    } else if (item.inViewport) {
      pass2Chrome.push(item);
    } else {
      pass3Offscreen.push(item);
    }
  }

  const ordered = [
    ...pass0Query,
    ...pass1Content,
    ...pass1Buttons,
    ...pass2Chrome,
    ...pass3Offscreen,
    ...pass3LiveRegion,
  ];
  const perFrameLabelCount = new Map<string, number>();
  const selected: T[] = [];

  for (const item of ordered) {
    if (selected.length >= maxRefs) break;
    const normalizedName = item.name.trim().toLowerCase().replace(/\s+/g, " ");
    if (normalizedName.length > 0) {
      const capKey = `${item.frameIndex}\0${item.role.toLowerCase()}\0${normalizedName}`;
      const seen = perFrameLabelCount.get(capKey) ?? 0;
      const effectiveCap = item.inLiveRegion
        ? Math.min(maxPerLabel, MAX_LIVE_REGION_REFS_PER_LABEL)
        : maxPerLabel;
      if (seen >= effectiveCap) continue;
      perFrameLabelCount.set(capKey, seen + 1);
    }
    selected.push(item);
  }
  return selected;
}

type Entry = {
  handle: ElementHandle<HTMLElement | SVGElement>;
  frame: Frame;
  url: string;
  rowIdentity?: string;
};
const REF_TTL_MS = 90_000;
interface RefSnapshot {
  entries: Map<string, Entry>;
  expiresAt: number;
  dispose?: () => void;
}
const snapshots = new WeakMap<Page, RefSnapshot>();
let sequence = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

// Playwright serializes every property name on every candidate over CDP. Keep
// this internal tuple local to the scan and unpack it before ranking or redaction.
type RefMetadata = [
  role: string, name: string, inMain: boolean, inViewport: boolean, isButtonLike: boolean,
  inLiveRegion: boolean, matchesQuery: boolean, context?: string, rowIdentity?: string,
];

type FrameCandidate = PrioritizableRefCandidate & {
  handle: ElementHandle<HTMLElement | SVGElement>;
  frame: Frame;
  url: string;
  context?: string;
  rowIdentity?: string;
};

// Keep actual element identity outside page JS. Re-querying a selector after a render can hit a different button.
export async function snapshotRefs(
  page: Page,
  allowed: (url: string) => boolean,
  sanitize?: (text: string) => string,
  options?: { maxNameChars?: number; scopeSelector?: string; query?: string },
) {
  const maxNameChars = options?.maxNameChars ?? 100;
  const scopeSelector = options?.scopeSelector?.trim() || undefined;
  const queryLower = options?.query?.trim().toLowerCase() || undefined;
  snapshots.get(page)?.dispose?.();
  const entries = new Map<string, Entry>();
  const snapshot: RefSnapshot = { entries, expiresAt: Number.POSITIVE_INFINITY };
  snapshots.set(page, snapshot);

  const allCandidates: FrameCandidate[] = [];
  const frames = page.frames().slice(0, scopeSelector ? 1 : 12);
  const MAX_FRAME_SCAN = 320;
  const overlayClosestSel = `[${AGENT_OVERLAY_ATTR}="1"]`;

  for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
    const frame = frames[frameIndex]!;
    const url = frame.url();
    if (!allowed(url)) continue;

    // Scan metadata in one pass and keep the original elements in the frame until selection.
    if (typeof frame.evaluateHandle === "function") {
      const scanHandle = await frame
        .evaluateHandle(
          ({
            semanticSel,
            rowSel,
            contextSel,
            identitySel,
            maxScan,
            overlaySel,
            scopeSel,
            qLower,
          }: {
            semanticSel: string;
            rowSel: string;
            contextSel: string;
            identitySel: string;
            maxScan: number;
            overlaySel: string;
            scopeSel?: string;
            qLower?: string;
          }) => {
            const root: ParentNode | null = scopeSel ? document.querySelector(scopeSel) : document;
            const elements: Element[] = [];
            const metas: RefMetadata[] = [];
            if (!root) return { elements, metas };
            const vw = window.innerWidth || document.documentElement.clientWidth || 0;
            const vh = window.innerHeight || document.documentElement.clientHeight || 0;
            const normalizeName = (value: string | null | undefined): string =>
              (value || "").replace(/\s+/g, " ").trim();
            const resolveLabelledBy = (target: Element): string => {
              const rawIds = target.getAttribute("aria-labelledby");
              if (!rawIds) return "";
              const doc = target.ownerDocument || document;
              const parts: string[] = [];
              for (const id of rawIds.split(/\s+/)) {
                if (!id) continue;
                const refEl = doc.getElementById(id);
                const text = normalizeName(refEl?.textContent);
                if (text) parts.push(text);
              }
              return parts.join(" ");
            };

            const seen = new Set<Element>();
            const closestAcrossShadow = (el: Element, sel: string): Element | null => {
              let cur: Element | null = el;
              for (let d = 0; cur && d < 32; d += 1) {
                const hit = cur.closest(sel);
                if (hit) return hit;
                const rootNode = cur.getRootNode();
                if (rootNode instanceof ShadowRoot && rootNode.host) {
                  cur = rootNode.host;
                } else {
                  break;
                }
              }
              return null;
            };

            const collectDeep = (startRoot: ParentNode, selector: string, cap: number): Element[] => {
              const collected: Element[] = [];
              if (startRoot instanceof Element && startRoot.matches(selector)) collected.push(startRoot);
              const stack: Array<{ node: ParentNode; depth: number }> = [{ node: startRoot, depth: 0 }];
              if (startRoot instanceof Element && startRoot.shadowRoot) {
                stack.unshift({ node: startRoot.shadowRoot, depth: 1 });
              }
              const visitedRoots = new Set<ParentNode>();
              while (stack.length > 0 && collected.length < cap) {
                const { node, depth } = stack.pop()!;
                if (visitedRoots.has(node)) continue;
                visitedRoots.add(node);
                const matched = node.querySelectorAll(selector);
                for (let i = 0; i < matched.length && collected.length < cap; i += 1) {
                  collected.push(matched[i]!);
                }
                if (depth < 4) {
                  const descendants = node.querySelectorAll("*");
                  const shadowScanLimit = Math.min(descendants.length, 2_000);
                  for (let i = shadowScanLimit - 1; i >= 0; i -= 1) {
                    const candidate = descendants[i]!;
                    if (candidate.getAttribute("data-hansonhub-overlay") === "1") {
                      continue;
                    }
                    if (candidate.shadowRoot) {
                      stack.push({ node: candidate.shadowRoot, depth: depth + 1 });
                    }
                  }
                }
              }
              return collected;
            };

            const inspectEl = (el: Element, isExtraRow: boolean): void => {
              if (elements.length >= maxScan || seen.has(el)) return;
              if (closestAcrossShadow(el, overlaySel)) return;
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return;
              const style = getComputedStyle(el);
              if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") {
                return;
              }
              const tag = el.tagName.toLowerCase();
              const explicitRole = (el.getAttribute("role") || "").trim().toLowerCase();
              const inMain = Boolean(closestAcrossShadow(el, 'main, [role="main"]'));
              const inLiveRegion =
                Boolean(
                  closestAcrossShadow(
                    el,
                    '[role="status"], [role="alert"], [role="log"], [aria-live="polite"], [aria-live="assertive"]',
                  ),
                ) &&
                !closestAcrossShadow(
                  el,
                  'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]',
                );
              const inViewport =
                vw > 0 && vh > 0
                  ? rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw
                  : true;

              if (isExtraRow) {
                if (el.matches(semanticSel)) return;
                if (!inMain) return;
                if (style.cursor !== "pointer") return;
                if (rect.height > Math.max(240, vh * 0.55) || el.children.length > 24) return;
                const rawRowText =
                  normalizeName(el.getAttribute("aria-label")) ||
                  resolveLabelledBy(el) ||
                  normalizeName(el.getAttribute("title")) ||
                  normalizeName(el.textContent);
                if (!rawRowText || rawRowText.length > 500) return;
                const role = explicitRole || "row";
                seen.add(el);
                elements.push(el);
                const matchesQuery = qLower ? rawRowText.toLowerCase().includes(qLower) || role.includes(qLower) : false;
                metas.push([role, rawRowText, inMain, inViewport, false, inLiveRegion, matchesQuery]);
                return;
              }

              const role = explicitRole || (tag === "summary" ? "button" : tag);
              const isFormOrCheckControl =
                tag === "input" ||
                tag === "select" ||
                tag === "textarea" ||
                role === "checkbox" ||
                role === "radio";
              const associatedLabelText = isFormOrCheckControl
                ? normalizeName((el as HTMLInputElement).labels?.[0]?.textContent) ||
                  normalizeName(el.closest("label")?.textContent) ||
                  normalizeName(el.getAttribute("title"))
                : "";
              const rawName =
                normalizeName(el.getAttribute("aria-label")) ||
                resolveLabelledBy(el) ||
                normalizeName(el.getAttribute("placeholder")) ||
                associatedLabelText ||
                normalizeName(el.textContent) ||
                normalizeName(el.getAttribute("title"));
              const ancestor = el.parentElement ?? (el.getRootNode() instanceof ShadowRoot
                ? (el.getRootNode() as ShadowRoot).host
                : null);
              const contextEl = ancestor && closestAcrossShadow(ancestor, contextSel);
              const row = closestAcrossShadow(el, identitySel) as HTMLElement | null;
              const rowIdentity = row ? row.innerText?.slice(0, 2048) : undefined;
              const context = contextEl
                ? normalizeName(contextEl.getAttribute("aria-label")) ||
                  resolveLabelledBy(contextEl) ||
                  normalizeName(contextEl.matches("fieldset,dialog,[role='dialog']")
                    ? contextEl.querySelector("legend,h1,h2,h3")?.textContent
                    : (contextEl as HTMLElement).innerText)
                : "";
              const isButtonLike = role === "button" || tag === "button";
              seen.add(el);
              elements.push(el);
              const matchesQuery = qLower
                ? rawName.toLowerCase().includes(qLower) || role.includes(qLower) || context.toLowerCase().includes(qLower)
                : false;
              metas.push([
                role, rawName, inMain, inViewport, isButtonLike, inLiveRegion, matchesQuery,
                context.slice(0, 2048), rowIdentity,
              ]);
            };

            const semanticNodes = collectDeep(root, semanticSel, maxScan * 2);
            for (let i = 0; i < semanticNodes.length && elements.length < maxScan; i += 1) {
              inspectEl(semanticNodes[i]!, false);
            }
            if (elements.length < maxScan) {
              const rowNodes = collectDeep(root, rowSel, maxScan);
              for (let i = 0; i < rowNodes.length && elements.length < maxScan; i += 1) {
                inspectEl(rowNodes[i]!, true);
              }
            }
            return { elements, metas };
          },
          {
            semanticSel: DOM_INTERACTIVE_SELECTOR,
            rowSel: DOM_MAIN_ROW_SELECTOR,
            contextSel: REF_CONTEXT_SELECTOR,
            identitySel: REF_ROW_SELECTOR,
            maxScan: MAX_FRAME_SCAN,
            overlaySel: overlayClosestSel,
            scopeSel: scopeSelector,
            qLower: queryLower,
          },
        )
        .catch(() => null);

      if (scanHandle) {
        try {
          const packed = await scanHandle.evaluate((r) => r.metas).catch(() => []);
          const metas = packed.map(([role, name, inMain, inViewport, isButtonLike, inLiveRegion, matchesQuery, context, rowIdentity], index) => ({
            index, frameIndex, role, name, inMain, inViewport, isButtonLike, inLiveRegion, matchesQuery, context, rowIdentity,
          }));
          if (metas.length > 0 && frame.url() === url) {
            // Label caps are per frame, so no candidate beyond this frame's top 100
            // can win the global pass. Project the original nodes by index, never by
            // re-querying the DOM. This replaces getProperty with one evaluateHandle.
            const selected = metas.length > MAX_SNAPSHOT_REFS ? selectPrioritizedRefCandidates(metas) : metas;
            const elementsHandle = selected === metas
              ? await scanHandle.getProperty("elements").catch(() => null)
              : await scanHandle.evaluateHandle(
                  (scan, indices) => {
                    const nodes: Element[] = [];
                    for (let i = 0; i < indices.length; i++) nodes[i] = scan.elements[indices[i]!]!;
                    return nodes;
                  },
                  selected.map((item) => item.index),
                ).catch(() => null);
            if (elementsHandle) {
              try {
                const props = await elementsHandle.getProperties();
                for (let i = 0; i < selected.length; i += 1) {
                  const propHandle = props.get(String(i));
                  const elHandle = propHandle?.asElement() as ElementHandle<HTMLElement | SVGElement> | null;
                  if (!elHandle) {
                    if (propHandle) void propHandle.dispose().catch(() => {});
                    continue;
                  }
                  if (frame.url() !== url) {
                    void elHandle.dispose().catch(() => {});
                    continue;
                  }
                  allCandidates.push({
                    handle: elHandle,
                    frame,
                    url,
                    ...selected[i]!,
                  });
                }
                for (const [k, prop] of props.entries()) {
                  if (!/^\d+$/.test(k)) {
                    void prop.dispose().catch(() => {});
                  }
                }
              } finally {
                void elementsHandle.dispose().catch(() => {});
              }
            }
          }
        } finally {
          void scanHandle.dispose().catch(() => {});
        }
        continue;
      }
    }

    // Fallback for lightweight mock frames in unit tests that only implement `frame.$$`.
    const semanticHandles = await frame.$$(INTERACTIVE_REF_SELECTOR).catch(() => []);
    const rowHandles = await frame.$$(MAIN_CLICKABLE_ROW_SELECTOR).catch(() => []);

    const rawSemantic = semanticHandles.slice(0, MAX_FRAME_SCAN);
    for (const h of semanticHandles.slice(MAX_FRAME_SCAN)) void h.dispose().catch(() => {});
    const remainingRowBudget = Math.max(0, MAX_FRAME_SCAN - rawSemantic.length);
    const rawRows = rowHandles.slice(0, remainingRowBudget);
    for (const h of rowHandles.slice(remainingRowBudget)) void h.dispose().catch(() => {});

    const evalOne = (handle: ElementHandle<HTMLElement | SVGElement>, isExtraRow: boolean) =>
      handle
        .evaluate(
          (el, { extraRow, semanticSel, contextSel, identitySel, overlaySel, qLower }) => {
            if (el.closest?.(overlaySel)) return null;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return null;
            const style = getComputedStyle(el);
            if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") {
              return null;
            }
            const tag = el.tagName.toLowerCase();
            const explicitRole = (el.getAttribute("role") || "").trim().toLowerCase();
            const inMain = Boolean(el.closest('main, [role="main"]'));
            const inLiveRegion =
              Boolean(
                el.closest(
                  '[role="status"], [role="alert"], [role="log"], [aria-live="polite"], [aria-live="assertive"]',
                ),
              ) &&
              !el.closest(
                'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]',
              );
            const vw = window.innerWidth || document.documentElement.clientWidth || 0;
            const vh = window.innerHeight || document.documentElement.clientHeight || 0;
            const inViewport =
              vw > 0 && vh > 0
                ? rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw
                : true;

            const normalizeName = (value: string | null | undefined): string =>
              (value || "").replace(/\s+/g, " ").trim();
            const resolveLabelledBy = (target: Element): string => {
              const rawIds = target.getAttribute("aria-labelledby");
              if (!rawIds) return "";
              const doc = target.ownerDocument || document;
              const parts: string[] = [];
              for (const id of rawIds.split(/\s+/)) {
                if (!id) continue;
                const refEl = doc.getElementById(id);
                const text = normalizeName(refEl?.textContent);
                if (text) parts.push(text);
              }
              return parts.join(" ");
            };

            if (extraRow) {
              if (el.matches(semanticSel)) return null;
              if (!inMain) return null;
              if (style.cursor !== "pointer") return null;
              if (rect.height > Math.max(240, vh * 0.55) || el.children.length > 24) return null;
              const rawRowText =
                normalizeName(el.getAttribute("aria-label")) ||
                resolveLabelledBy(el) ||
                normalizeName(el.getAttribute("title")) ||
                normalizeName(el.textContent);
              if (!rawRowText || rawRowText.length > 500) return null;
              const role = explicitRole || "row";
              return {
                role,
                name: rawRowText,
                inMain,
                inViewport,
                isButtonLike: false,
                inLiveRegion,
                matchesQuery: qLower ? rawRowText.toLowerCase().includes(qLower) || role.includes(qLower) : false,
              };
            }

            const role = explicitRole || (tag === "summary" ? "button" : tag);
            const isFormOrCheckControl =
              tag === "input" ||
              tag === "select" ||
              tag === "textarea" ||
              role === "checkbox" ||
              role === "radio";
            const associatedLabelText = isFormOrCheckControl
              ? normalizeName((el as HTMLInputElement).labels?.[0]?.textContent) ||
                normalizeName(el.closest("label")?.textContent) ||
                normalizeName(el.getAttribute("title"))
              : "";
            const rawName =
              normalizeName(el.getAttribute("aria-label")) ||
              resolveLabelledBy(el) ||
              normalizeName(el.getAttribute("placeholder")) ||
              associatedLabelText ||
              normalizeName(el.textContent) ||
              normalizeName(el.getAttribute("title"));
            const contextEl = el.parentElement?.closest(contextSel);
            const row = el.closest(identitySel) as HTMLElement | null;
            const context = contextEl
              ? normalizeName(contextEl.getAttribute("aria-label")) ||
                resolveLabelledBy(contextEl) ||
                normalizeName(contextEl.matches("fieldset,dialog,[role='dialog']")
                  ? contextEl.querySelector("legend,h1,h2,h3")?.textContent
                  : (contextEl as HTMLElement).innerText)
              : "";
            const isButtonLike = role === "button" || tag === "button";
            return {
              role,
              name: rawName,
              context: context.slice(0, 2048),
              rowIdentity: row?.innerText?.slice(0, 2048),
              inMain,
              inViewport,
              isButtonLike,
              inLiveRegion,
              matchesQuery: qLower
                ? rawName.toLowerCase().includes(qLower) || role.includes(qLower) || context.toLowerCase().includes(qLower)
                : false,
            };
          },
          {
            extraRow: isExtraRow,
            semanticSel: DOM_INTERACTIVE_SELECTOR,
            contextSel: REF_CONTEXT_SELECTOR,
            identitySel: REF_ROW_SELECTOR,
            overlaySel: overlayClosestSel,
            qLower: queryLower,
          },
        )
        .catch(() => null);

    const frameHandles = [...rawSemantic, ...rawRows];
    const metadata = await Promise.all([
      ...rawSemantic.map((h) => evalOne(h, false)),
      ...rawRows.map((h) => evalOne(h, true)),
    ]);

    for (let i = 0; i < frameHandles.length; i += 1) {
      const handle = frameHandles[i]!;
      const meta = metadata[i];
      if (!meta || frame.url() !== url) {
        void handle.dispose().catch(() => {});
        continue;
      }
      allCandidates.push({
        handle,
        frame,
        url,
        frameIndex,
        ...meta,
      });
    }
  }

  if (snapshots.get(page) !== snapshot) {
    for (const { handle } of allCandidates) void handle.dispose().catch(() => {});
    return [];
  }
  const chosen = selectPrioritizedRefCandidates(allCandidates, MAX_SNAPSHOT_REFS, MAX_REFS_PER_LABEL);
  const chosenSet = new Set(chosen);
  for (const item of allCandidates) {
    if (!chosenSet.has(item)) {
      void item.handle.dispose().catch(() => {});
    }
  }

  const refs: ElementRefSummary[] = [];
  for (const item of chosen) {
    if (item.frame.url() !== item.url) {
      void item.handle.dispose().catch(() => {});
      continue;
    }
    const ref = "@e" + ++sequence;
    entries.set(ref, { handle: item.handle, frame: item.frame, url: item.url, rowIdentity: item.rowIdentity });
    const cleanName = (sanitize ? sanitize(item.name) : item.name).slice(0, maxNameChars);
    const context = item.context ? (sanitize ? sanitize(item.context) : item.context) : "";
    refs.push({ ref, role: item.role, name: cleanName, ...(context ? { context: context.slice(0, maxNameChars) } : {}) });
  }

  snapshot.expiresAt = Date.now() + REF_TTL_MS;
  // A TTL timer otherwise keeps a closed page and its remote handles alive for 90s.
  if (entries.size > 0) {
    const dispose = () => {
      clearTimeout(timer);
      page.off?.("close", dispose);
      snapshot.dispose = undefined;
      for (const { handle } of entries.values()) void handle.dispose().catch(() => {});
      entries.clear();
    };
    const timer = setTimeout(dispose, REF_TTL_MS);
    timer.unref();
    snapshot.dispose = dispose;
    if (page.isClosed?.()) dispose();
    else page.once?.("close", dispose);
  }
  return refs;
}

export async function resolveRef(page: Page, ref: string) {
  const snapshot = snapshots.get(page);
  const stale = (reasonCode: string) => new HansonError(
    "STALE_REF",
    "Call read_page for a fresh ref. Use a scoped selector or query to locate the intended control.",
    { reasonCode },
  );
  if (snapshot && snapshot.expiresAt <= Date.now()) throw stale("REF_EXPIRED");
  if (!snapshot) throw stale("REF_NOT_IN_SNAPSHOT");
  const entry = snapshot.entries.get(ref);
  if (!entry) throw stale("REF_NOT_IN_SNAPSHOT");
  if (entry.frame.url() !== entry.url) throw stale("REF_NAVIGATED");
  if (entry.frame.isDetached()) throw stale("REF_DETACHED");
  const state = await entry.handle.evaluate((el, { rowIdentity, rowSelector }) => {
    if (!el.isConnected || el.ownerDocument !== document) return "detached";
    if (rowIdentity === undefined) return "current";
    let cursor: Element | null = el;
    while (cursor) {
      const row = cursor.closest(rowSelector) as HTMLElement | null;
      if (row) return row.innerText?.slice(0, 2048) === rowIdentity ? "current" : "changed";
      const root = cursor.getRootNode();
      cursor = root instanceof ShadowRoot ? root.host : null;
    }
    return "changed";
  }, { rowIdentity: entry.rowIdentity, rowSelector: REF_ROW_SELECTOR }).catch(() => null);
  if (entry.frame.url() !== entry.url) throw stale("REF_NAVIGATED");
  if (!state || state === "detached") throw stale("REF_DETACHED");
  if (state === "changed") throw stale("REF_CONTEXT_CHANGED");
  if (snapshots.get(page) !== snapshot) throw stale("REF_NOT_IN_SNAPSHOT");
  if (snapshot.expiresAt <= Date.now()) throw stale("REF_EXPIRED");
  return { handle: entry.handle, targetUrl: entry.url };
}
