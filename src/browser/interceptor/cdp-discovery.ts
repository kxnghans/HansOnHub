import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { managedDownloadPath } from "../managed-downloads";
import {
  CDP_TARGET_LOOKUP_TIMEOUT_MS,
  MAX_TRACKED_CDP_TARGETS,
  type CdpDownloadProgressEvent,
  type CdpDownloadWillBeginEvent,
  type CdpTargetInfoEvent,
  type CdpTargetMetadata,
} from "./constants-and-types";
import { isBlankUrl } from "./request-utils";

export interface BrowserCdpDiscoveryHost {
  readonly context: BrowserContext;
  readonly externalBrowser: boolean;
  readonly pageTargetIds: WeakMap<Page, string>;
  readonly assignedTargetIds: Set<string>;
  readonly ownedTargetIds: Map<string, unknown>;
  readonly popupTargetOwners: Map<string, unknown>;
  readonly operatorTargetIds: Set<string>;
  isOperatorPage(page: Page): boolean;
  isOwnedPage(page: Page): boolean;
  bindPageTargetId(page: Page, targetId: string): void;
  onDownloadWillBegin(event: CdpDownloadWillBeginEvent): void;
  onDownloadProgress(event: CdpDownloadProgressEvent): void;
}

/**
 * Manages the browser-level CDP session used for `Target.targetCreated` discovery,
 * opener-metadata caching, and `Browser.downloadWillBegin` / `Browser.downloadProgress` routing.
 */
export class BrowserCdpDiscovery {
  private readonly host: BrowserCdpDiscoveryHost;
  private readonly targetMetaById = new Map<string, CdpTargetMetadata>();
  private readonly pendingTargetLookups = new WeakMap<Page, Promise<CdpTargetMetadata | null>>();
  private browserCdpSession: CDPSession | null = null;
  private cdpDiscoveryAvailable = false;
  private discoverTargetsEnabled = false;
  private targetCreatedListener: ((event: CdpTargetInfoEvent) => void) | null = null;
  private targetInfoChangedListener: ((event: CdpTargetInfoEvent) => void) | null = null;
  private browserDownloadBeginListener: ((event: CdpDownloadWillBeginEvent) => void) | null = null;
  private browserDownloadProgressListener: ((event: CdpDownloadProgressEvent) => void) | null =
    null;

  constructor(host: BrowserCdpDiscoveryHost) {
    this.host = host;
  }

  public get available(): boolean {
    return this.cdpDiscoveryAvailable;
  }

  public getTargetMetadataById(targetId: string): CdpTargetMetadata | undefined {
    return this.targetMetaById.get(targetId);
  }

  public clearMetadata(): void {
    this.targetMetaById.clear();
  }

  /**
   * Attach a browser-level CDP session for `Target.targetCreated` discovery so manually opened
   * operator tabs (no `openerId`/`openerFrameId`) can be distinguished from agent popups
   * (including `rel="noopener"` links). Falls back cleanly on mock contexts without CDP.
   */
  public async install(): Promise<void> {
    const browser =
      typeof this.host.context.browser === "function" ? this.host.context.browser() : null;
    if (!browser || typeof browser.newBrowserCDPSession !== "function") {
      this.cdpDiscoveryAvailable = false;
      return;
    }

    let session: CDPSession;
    try {
      session = await browser.newBrowserCDPSession();
    } catch {
      this.cdpDiscoveryAvailable = false;
      return;
    }

    this.browserCdpSession = session;
    this.targetCreatedListener = (event: CdpTargetInfoEvent) => {
      if (event.targetInfo?.targetId) {
        this.recordTargetMetadata(event.targetInfo);
      }
    };
    this.targetInfoChangedListener = (event: CdpTargetInfoEvent) => {
      if (event.targetInfo?.targetId) {
        this.recordTargetMetadata(event.targetInfo);
      }
    };
    this.browserDownloadBeginListener = (event) => {
      this.host.onDownloadWillBegin(event);
    };
    this.browserDownloadProgressListener = (event) => {
      this.host.onDownloadProgress(event);
    };

    session.on("Target.targetCreated", this.targetCreatedListener);
    session.on("Target.targetInfoChanged", this.targetInfoChangedListener);
    session.on("Browser.downloadWillBegin", this.browserDownloadBeginListener as never);
    session.on("Browser.downloadProgress", this.browserDownloadProgressListener as never);
    const downloadPath = !this.host.externalBrowser && managedDownloadPath(browser);
    if (downloadPath) {
      // Chromium enables events per CDP session. Keep Page telemetry as a fallback.
      await session
        .send("Browser.setDownloadBehavior", {
          behavior: "allowAndName",
          eventsEnabled: true,
          downloadPath,
        })
        .catch(() => {});
    }

    try {
      await session.send("Target.setDiscoverTargets", { discover: true });
      this.discoverTargetsEnabled = true;
      this.cdpDiscoveryAvailable = true;
    } catch {
      // Fallback to one-shot Target.getTargets when continuous target discovery is unavailable.
      try {
        const snapshot = await session.send("Target.getTargets");
        for (const info of snapshot.targetInfos) {
          if (info.targetId) {
            this.recordTargetMetadata(info);
          }
        }
        this.discoverTargetsEnabled = false;
        this.cdpDiscoveryAvailable = true;
      } catch {
        await this.uninstall();
        return;
      }
    }

    // Seed target IDs for pre-existing operator tabs so operator OAuth popups stay unrestricted.
    for (const existingPage of this.host.context.pages()) {
      if (this.host.isOperatorPage(existingPage) && !this.host.isOwnedPage(existingPage)) {
        const meta = await this.getPageTargetMetadata(existingPage);
        if (
          meta &&
          !this.host.isOwnedPage(existingPage) &&
          !this.host.ownedTargetIds.has(meta.targetId)
        ) {
          this.host.operatorTargetIds.add(meta.targetId);
        }
      }
    }
  }

  public async uninstall(): Promise<void> {
    const session = this.browserCdpSession;
    const wasDiscovering = this.discoverTargetsEnabled;
    this.browserCdpSession = null;
    this.cdpDiscoveryAvailable = false;
    this.discoverTargetsEnabled = false;

    if (!session) {
      return;
    }

    if (this.targetCreatedListener) {
      session.off("Target.targetCreated", this.targetCreatedListener);
      this.targetCreatedListener = null;
    }
    if (this.targetInfoChangedListener) {
      session.off("Target.targetInfoChanged", this.targetInfoChangedListener);
      this.targetInfoChangedListener = null;
    }
    if (this.browserDownloadBeginListener) {
      session.off("Browser.downloadWillBegin", this.browserDownloadBeginListener as never);
      this.browserDownloadBeginListener = null;
    }
    if (this.browserDownloadProgressListener) {
      session.off("Browser.downloadProgress", this.browserDownloadProgressListener as never);
      this.browserDownloadProgressListener = null;
    }

    if (wasDiscovering) {
      await session.send("Target.setDiscoverTargets", { discover: false }).catch(() => {});
    }
    await session.detach().catch(() => {});
  }

  /**
   * Look up and cache a page's CDP target metadata (`targetId`, `openerId`, `openerFrameId`).
   * Deduplicates concurrent lookups between `context.on("page")` and `context.route`.
   */
  public async getPageTargetMetadata(page: Page): Promise<CdpTargetMetadata | null> {
    const cachedTargetId = this.host.pageTargetIds.get(page);
    if (cachedTargetId) {
      const cachedMeta = this.targetMetaById.get(cachedTargetId);
      if (cachedMeta) {
        return cachedMeta;
      }
    }

    const pending = this.pendingTargetLookups.get(page);
    if (pending) {
      return pending;
    }

    const lookupPromise = this.fetchPageTargetMetadata(page).finally(() => {
      if (this.pendingTargetLookups.get(page) === lookupPromise) {
        this.pendingTargetLookups.delete(page);
      }
    });
    this.pendingTargetLookups.set(page, lookupPromise);
    return lookupPromise;
  }

  /**
   * Merge and store CDP target opener metadata while preserving any creation-time opener fields.
   */
  private recordTargetMetadata(info: CdpTargetMetadata): CdpTargetMetadata {
    const existing = this.targetMetaById.get(info.targetId);
    const merged: CdpTargetMetadata = {
      targetId: info.targetId,
      openerId: info.openerId ?? existing?.openerId,
      openerFrameId: info.openerFrameId ?? existing?.openerFrameId,
    };

    if (!existing && this.targetMetaById.size >= MAX_TRACKED_CDP_TARGETS) {
      const oldestKey = this.targetMetaById.keys().next().value;
      if (oldestKey !== undefined) {
        this.targetMetaById.delete(oldestKey);
      }
    }

    this.targetMetaById.set(info.targetId, merged);
    return merged;
  }

  private async fetchPageTargetMetadata(page: Page): Promise<CdpTargetMetadata | null> {
    if (page.isClosed()) {
      return null;
    }

    // Fast path: resolve via the browser-level CDP session (`Target.getTargets`) so we never
    // stall `context.newCDPSession(page)` while `context.route` is pausing a brand-new tab's
    // initial navigation on Linux/macOS Chromium.
    if (this.browserCdpSession) {
      try {
        const snapshot = await this.browserCdpSession.send("Target.getTargets");
        if (page.isClosed()) {
          return null;
        }
        const unassignedPages: Array<{ targetId: string; url: string }> = [];
        for (const item of snapshot.targetInfos) {
          if (!item.targetId) {
            continue;
          }
          this.recordTargetMetadata(item);
          if (
            item.type === "page" &&
            !item.url.startsWith("devtools://") &&
            !item.url.startsWith("chrome-extension://") &&
            !this.host.assignedTargetIds.has(item.targetId) &&
            !this.host.ownedTargetIds.has(item.targetId) &&
            !this.host.popupTargetOwners.has(item.targetId) &&
            !this.host.operatorTargetIds.has(item.targetId)
          ) {
            unassignedPages.push({ targetId: item.targetId, url: item.url });
          }
        }

        // If this page already has a bound targetId (for example after targetMetaById LRU
        // eviction), return its refreshed metadata directly instead of matching another tab.
        const knownId = this.host.pageTargetIds.get(page);
        if (knownId) {
          const refreshedKnown = this.targetMetaById.get(knownId);
          if (refreshedKnown) {
            return refreshedKnown;
          }
        }

        let matchedTargetId: string | null = null;
        if (unassignedPages.length === 1) {
          matchedTargetId = unassignedPages[0]!.targetId;
        } else if (unassignedPages.length > 1) {
          const pageUrl = page.url();
          if (!isBlankUrl(pageUrl)) {
            const urlMatches = unassignedPages.filter((candidate) => candidate.url === pageUrl);
            if (urlMatches.length === 1) {
              matchedTargetId = urlMatches[0]!.targetId;
            }
          }
        }

        if (matchedTargetId) {
          const matchedMeta = this.targetMetaById.get(matchedTargetId);
          if (matchedMeta) {
            this.host.bindPageTargetId(page, matchedTargetId);
            return matchedMeta;
          }
        }
      } catch {
        // Fall through to per-page CDP lookup below.
      }
    }

    if (typeof this.host.context.newCDPSession !== "function") {
      return null;
    }

    let timedOut = false;
    let tempSession: CDPSession | null = null;
    const lookup = (async (): Promise<CdpTargetMetadata | null> => {
      try {
        const session = await this.host.context.newCDPSession(page);
        if (timedOut) {
          void session.detach().catch(() => {});
          return null;
        }
        tempSession = session;
        const response = await session.send("Target.getTargetInfo");
        const targetInfo = response?.targetInfo;
        if (!targetInfo?.targetId) {
          return null;
        }

        this.host.bindPageTargetId(page, targetInfo.targetId);
        let merged = this.recordTargetMetadata({
          targetId: targetInfo.targetId,
          openerId: targetInfo.openerId,
          openerFrameId: targetInfo.openerFrameId,
        });

        // When continuous target discovery is off, refresh via Target.getTargets if opener info is absent.
        if (
          !merged.openerId &&
          !merged.openerFrameId &&
          !this.discoverTargetsEnabled &&
          this.browserCdpSession
        ) {
          try {
            const snapshot = await this.browserCdpSession.send("Target.getTargets");
            for (const item of snapshot.targetInfos) {
              if (item.targetId) {
                this.recordTargetMetadata(item);
              }
            }
            merged = this.targetMetaById.get(targetInfo.targetId) ?? merged;
          } catch {
            // Keep Target.getTargetInfo result if Target.getTargets fails.
          }
        }

        return merged;
      } catch {
        return null;
      } finally {
        if (tempSession) {
          const toDetach = tempSession;
          tempSession = null;
          if (timedOut) {
            void toDetach.detach().catch(() => {});
          } else {
            await toDetach.detach().catch(() => {});
          }
        }
      }
    })();

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        lookup,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, CDP_TARGET_LOOKUP_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }
}
