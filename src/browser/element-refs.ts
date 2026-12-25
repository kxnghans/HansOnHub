import type { ElementHandle, Page, Frame } from "playwright-core";
import { HansonError } from "../contracts";

export const MAX_SNAPSHOT_REFS = 100;
export const MAX_REFS_PER_LABEL = 5;
export const MAX_LIVE_REGION_REFS_PER_LABEL = 2;

export const INTERACTIVE_REF_SELECTOR =
  'a[href]:visible,button:visible,input:visible,textarea:visible,select:visible,[role="button"]:visible,[role="link"]:visible,[role="textbox"]:visible,[role="checkbox"]:visible,[role="radio"]:visible,[role="switch"]:visible,[role="tab"]:visible,[role="menuitem"]:visible,[role="option"]:visible,[role="row"]:visible,[role="listitem"]:visible,[role="gridcell"]:visible,[contenteditable="true"]:visible,[contenteditable=""]:visible';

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
  const pass1Content: T[] = [];
  const pass1Buttons: T[] = [];
  const pass2Chrome: T[] = [];
  const pass3Offscreen: T[] = [];
  const pass3LiveRegion: T[] = [];

  for (const item of candidates) {
    if (item.inLiveRegion) {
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

type Entry = { handle: ElementHandle<HTMLElement | SVGElement>; frame: Frame; url: string };
const snapshots = new WeakMap<Page, Map<string, Entry>>();
let sequence = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

type FrameCandidate = PrioritizableRefCandidate & {
  handle: ElementHandle<HTMLElement | SVGElement>;
  frame: Frame;
  url: string;
};

// Keep actual element identity outside page JS. Re-querying a selector after a render can hit a different button.
export async function snapshotRefs(
  page: Page,
  allowed: (url: string) => boolean,
  sanitize?: (text: string) => string,
  options?: { maxNameChars?: number },
) {
  const maxNameChars = options?.maxNameChars ?? 100;
  const previous = snapshots.get(page);
  if (previous) for (const { handle } of previous.values()) void handle.dispose().catch(() => {});
  const entries = new Map<string, Entry>();
  snapshots.set(page, entries);

  const allCandidates: FrameCandidate[] = [];
  const frames = page.frames().slice(0, 12);

  for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
    const frame = frames[frameIndex]!;
    const url = frame.url();
    if (!allowed(url)) continue;

    // Collect semantic interactive elements + clickable rows inside main/[role="main"]
    // in a single in-frame pass when evaluateHandle is available; fall back to frame.$$.
    let frameHandles: ElementHandle<HTMLElement | SVGElement>[] = [];
    let metadata: Array<{
      role: string;
      name: string;
      inMain: boolean;
      inViewport: boolean;
      isButtonLike: boolean;
      inLiveRegion: boolean;
    } | null> = [];

    const semanticHandles = await frame.$$(INTERACTIVE_REF_SELECTOR).catch(() => []);
    const rowHandles = await frame.$$(MAIN_CLICKABLE_ROW_SELECTOR).catch(() => []);

    // Cap raw evaluation work per frame so huge virtualized lists stay snappy.
    const MAX_FRAME_SCAN = 320;
    const rawSemantic = semanticHandles.slice(0, MAX_FRAME_SCAN);
    for (const h of semanticHandles.slice(MAX_FRAME_SCAN)) void h.dispose().catch(() => {});
    const remainingRowBudget = Math.max(0, MAX_FRAME_SCAN - rawSemantic.length);
    const rawRows = rowHandles.slice(0, remainingRowBudget);
    for (const h of rowHandles.slice(remainingRowBudget)) void h.dispose().catch(() => {});

    const evalOne = (handle: ElementHandle<HTMLElement | SVGElement>, isExtraRow: boolean) =>
      handle
        .evaluate(
          (el, extraRow) => {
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
              // Skip elements already covered by semantic interactive selector.
              if (
                el.matches(
                  'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="row"],[role="listitem"],[role="gridcell"],[contenteditable="true"],[contenteditable=""]',
                )
              ) {
                return null;
              }
              if (!inMain) return null;
              if (style.cursor !== "pointer") return null;
              // Skip giant layout wrapper containers.
              if (rect.height > Math.max(240, vh * 0.55) || el.children.length > 24) return null;
              const rawRowText =
                normalizeName(el.getAttribute("aria-label")) ||
                resolveLabelledBy(el) ||
                normalizeName(el.getAttribute("title")) ||
                normalizeName(el.textContent);
              if (!rawRowText || rawRowText.length > 500) return null;
              return {
                role: explicitRole || "row",
                name: rawRowText,
                inMain,
                inViewport,
                isButtonLike: false,
                inLiveRegion,
              };
            }

            const role = explicitRole || tag;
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
            const isButtonLike = role === "button" || tag === "button";
            return { role, name: rawName, inMain, inViewport, isButtonLike, inLiveRegion };
          },
          isExtraRow,
        )
        .catch(() => null);

    frameHandles = [...rawSemantic, ...rawRows];
    metadata = await Promise.all([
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

  const chosen = selectPrioritizedRefCandidates(allCandidates, MAX_SNAPSHOT_REFS, MAX_REFS_PER_LABEL);
  const chosenSet = new Set(chosen);
  for (const item of allCandidates) {
    if (!chosenSet.has(item)) {
      void item.handle.dispose().catch(() => {});
    }
  }

  const refs: Array<{ ref: string; role: string; name: string }> = [];
  for (const item of chosen) {
    if (item.frame.url() !== item.url) {
      void item.handle.dispose().catch(() => {});
      continue;
    }
    const ref = "@e" + ++sequence;
    entries.set(ref, { handle: item.handle, frame: item.frame, url: item.url });
    const cleanName = (sanitize ? sanitize(item.name) : item.name).slice(0, maxNameChars);
    refs.push({ ref, role: item.role, name: cleanName });
  }

  const timer = setTimeout(() => {
    if (snapshots.get(page) !== entries) return;
    snapshots.delete(page);
    for (const { handle } of entries.values()) void handle.dispose().catch(() => {});
  }, 90_000);
  timer.unref();
  return refs;
}

export async function resolveRef(page: Page, ref: string) {
  const entry = snapshots.get(page)?.get(ref);
  if (
    !entry ||
    entry.frame.isDetached() ||
    entry.frame.url() !== entry.url ||
    !(await entry.handle.evaluate((el) => el.isConnected && el.ownerDocument === document).catch(() => false))
  ) {
    throw new HansonError("STALE_REF", "Read the page again before interacting.");
  }
  return { handle: entry.handle, targetUrl: entry.url };
}
