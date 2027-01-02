import type { Page } from "playwright-core";
import type {
  InteractAction,
  IPolicyEvaluator,
  IStateStore,
  KeyModifier,
} from "../../../contracts";
import type { OwnedClientTab } from "../../tab-manager";
import type {
  AgentVisualActionEvent,
  ShowOverlayActionInput,
} from "../agent-visual-overlay";

export const MAX_COPY_CHARS = 8_192;
export const MAX_PASTE_CHARS = 16_384;
export const MAX_EVALUATE_EXPRESSION_CHARS = 4_000;
export const MAX_EVALUATE_OUTPUT_CHARS = 8_192;
export const MAX_EVALUATE_TIMEOUT_MS = 5_000;

export const BLOCKED_EVALUATE_PATTERN =
  /\b(?:document\s*\.\s*cookie|localStorage|sessionStorage|indexedDB|caches\b|navigator\s*\.\s*(?:credentials|clipboard)|data-hansonhub-secret-field|FormData)\b|type\s*=\s*['"]?password['"]?|autocomplete\s*[^\n]{0,24}(?:password|cc-)/i;

export type OnVisualActionCallback = (
  page: Page,
  overlay: ShowOverlayActionInput,
  telemetry: AgentVisualActionEvent,
) => Promise<void> | void;

export interface InteractionParams {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  onTargetPage?: (page: Page) => void;
  /** Optional pre-dispatch hook invoked right before policy approval consumption & synthetic input. */
  beforeDispatch?: (targetPage: Page) => Promise<void>;
  /** Optional visual overlay + Watch HUD telemetry hook invoked on agent actions. */
  onVisualAction?: OnVisualActionCallback;
  /** True when an operator is actively watching (or the profile is headed) so scrolling/cursor motion animates smoothly. */
  isWatched?: () => boolean;
}

export type VisualEmitter = (overlay: ShowOverlayActionInput) => Promise<void>;

export interface PageActionContext {
  params: InteractionParams;
  targetPage: Page;
  pageUrl: string;
  pageOrigin: string;
  timeoutMs: number;
  canRead: (url: string) => boolean;
  emitVisual: VisualEmitter;
}

export function combineKeyWithModifiers(
  key: string,
  modifiers?: readonly KeyModifier[],
): string {
  if (!modifiers || modifiers.length === 0) return key;
  const existing = new Set(key.split("+").map((p) => p.trim().toLowerCase()));
  const prefix = modifiers.filter((m) => !existing.has(m.toLowerCase()));
  return prefix.length > 0 ? `${prefix.join("+")}+${key}` : key;
}

export async function runWithHeldModifiers<T>(
  page: Page,
  modifiers: readonly KeyModifier[] | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!modifiers || modifiers.length === 0) return fn();
  const held: KeyModifier[] = [];
  try {
    for (const mod of modifiers) {
      await page.keyboard.down(mod);
      held.push(mod);
    }
    return await fn();
  } finally {
    for (let i = held.length - 1; i >= 0; i -= 1) {
      await page.keyboard.up(held[i]!).catch(() => {});
    }
  }
}

/** Safe URL glob/substring matcher (supports `*` wildcards without user-controlled regex ReDoS). */
export function matchesWaitUrlPattern(currentUrl: string, pattern: string): boolean {
  const needle = pattern.trim();
  if (!needle) return false;
  if (!needle.includes("*")) {
    return currentUrl.includes(needle);
  }
  const escaped = needle
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`).test(currentUrl);
}
