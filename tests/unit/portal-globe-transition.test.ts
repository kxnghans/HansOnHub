import { expect, test } from "bun:test";
import { portalLocations, transitionPage } from "../../portal/src/utils/globe-transition";

test("all six portal destinations have distinct coordinates", () => {
  expect(Object.keys(portalLocations).sort()).toEqual([
    "account",
    "billing",
    "oauth",
    "pair",
    "privacy",
    "workspace",
  ]);
  expect(new Set(Object.values(portalLocations).map(String)).size).toBe(6);
});

test("navigation skips hidden, same-page and reduced motion, and releases the canvas and page on abort", () => {
  let reduced = false;
  let frames = 0;
  let canvases = 0;
  let animations = 0;
  let commits = 0;
  let draw: FrameRequestCallback | undefined;
  const animate = () => {
    animations++;
    return { cancel: () => animations-- };
  };
  const root = { animate } as unknown as HTMLElement;
  const canvas = {
    animate,
    getContext: () => ({ translate() {}, scale() {} }),
    setAttribute() {},
    remove: () => canvases--,
  };
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { dataset: {} },
    createElement: () => canvas,
    body: { append: () => canvases++ },
  });
  const stubs = {
    document: doc,
    window: {
      matchMedia: () => ({ matches: reduced }),
      setTimeout,
      clearTimeout,
      innerWidth: 800,
      innerHeight: 600,
    },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      draw = fn;
      return ++frames;
    },
    cancelAnimationFrame: () => {
      draw = undefined;
    },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globalThis, stubs);
    const start = (to: keyof typeof portalLocations) => {
      const controller = new AbortController();
      transitionPage(root, "workspace", to, controller.signal, () => commits++);
      return controller;
    };
    start("workspace");
    expect(commits).toBe(0);
    reduced = true;
    start("privacy");
    reduced = false;
    doc.hidden = true;
    start("billing");
    doc.hidden = false;
    expect(commits).toBe(2);
    expect(frames).toBe(0);

    const first = start("account");
    expect(canvases).toBe(1);
    expect(animations).toBe(2);
    first.abort();
    expect(draw).toBeUndefined();
    expect(commits).toBe(2);
    expect([canvases, animations]).toEqual([0, 0]);

    start("oauth");
    draw?.(performance.now() + 700);
    expect(commits).toBe(3);
    expect([canvases, animations]).toEqual([0, 0]);
    start("pair");
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(commits).toBe(4);
    expect([canvases, animations]).toEqual([0, 0]);
  } finally {
    for (const key of Object.keys(stubs)) {
      const descriptor = previous[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
