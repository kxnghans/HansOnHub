import type { ElementHandle, Page, Frame } from "playwright-core";
import { HansonError } from "../contracts";

type Entry = { handle: ElementHandle<HTMLElement | SVGElement>; frame: Frame; url: string };
const snapshots = new WeakMap<Page, Map<string, Entry>>();
let sequence = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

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
  const refs: Array<{ ref: string; role: string; name: string }> = [];
  for (const frame of page.frames().slice(0, 12)) {
    const url = frame.url();
    if (!allowed(url)) continue;
    const handles = await frame
      .$$(
        'a[href]:visible,button:visible,input:visible,textarea:visible,select:visible,[role=button]:visible,[role=textbox]:visible,[contenteditable="true"]:visible,[contenteditable=""]:visible',
      )
      .catch(() => []);
    const selected = handles.splice(0, 60 - refs.length);
    for (const handle of handles) void handle.dispose().catch(() => {});
    const names = await Promise.all(
      selected.map((handle) =>
        handle
          .evaluate((el) => ({
            role: el.getAttribute("role") || el.tagName.toLowerCase(),
            name: (
              el.getAttribute("aria-label") ||
              el.getAttribute("placeholder") ||
              (el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : el.textContent) ||
              ""
            ).trim(),
          }))
          .catch(() => null),
      ),
    );
    selected.forEach((handle, i) => {
      const label = names[i];
      if (!label || frame.url() !== url) {
        void handle.dispose().catch(() => {});
        return;
      }
      const ref = "@e" + ++sequence;
      entries.set(ref, { handle, frame, url });
      const cleanName = (sanitize ? sanitize(label.name) : label.name).slice(0, maxNameChars);
      refs.push({ ref, role: label.role, name: cleanName });
    });
    if (refs.length === 60) break;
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
