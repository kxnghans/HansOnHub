import { assertLoopbackBaseUrl, TrayDaemonClient } from "./daemon-client.ts";
import { buildTrayMenuModel } from "./menu-model.ts";
import { TrayStateStore } from "./tray-state.ts";
import type { TrayMenuAction, TrayMenuModel, TrayState } from "./types.ts";

/**
 * Pluggable host tray adapter interface implemented by:
 * - HeadlessJsonTrayAdapter (SwiftBar / Waybar / status-bar pipes / tests)
 * - Native platform hosts (macOS NSStatusItem, Linux StatusNotifierItem, Windows Shell_NotifyIcon)
 */
export interface NativeHostTrayAdapter {
  render(menu: TrayMenuModel): void | Promise<void>;
  dispose(): void | Promise<void>;
  openExternalUrl?(url: string): void | Promise<void>;
  onAction?(handler: (action: TrayMenuAction) => void | Promise<void>): void;
}

export interface HeadlessJsonTrayFrame extends TrayMenuModel {
  schemaVersion: 1;
  timestamp: string;
}

export interface HeadlessJsonTrayAdapterOptions {
  writeLine?: (line: string) => void;
  pretty?: boolean;
}

export class HeadlessJsonTrayAdapter implements NativeHostTrayAdapter {
  private readonly writeLine: (line: string) => void;
  private readonly pretty: boolean;
  private lastMenu: TrayMenuModel | null = null;
  private disposed = false;

  public constructor(options: HeadlessJsonTrayAdapterOptions = {}) {
    this.writeLine = options.writeLine ?? ((line) => process.stdout.write(`${line}\n`));
    this.pretty = options.pretty ?? false;
  }

  public getLastMenu(): TrayMenuModel | null {
    return this.lastMenu;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public render(menu: TrayMenuModel): void {
    this.lastMenu = menu;
    const frame: HeadlessJsonTrayFrame = {
      schemaVersion: 1,
      timestamp: new Date().toISOString(),
      ...menu,
    };
    const serialized = this.pretty ? JSON.stringify(frame, null, 2) : JSON.stringify(frame);
    this.writeLine(serialized);
  }

  public dispose(): void {
    this.disposed = true;
  }
}

export interface TrayControllerOptions {
  client: TrayDaemonClient;
  adapter: NativeHostTrayAdapter;
  store?: TrayStateStore;
  openUrl?: (url: string) => void | Promise<void>;
  onQuit?: () => void;
  onError?: (message: string) => void;
}

export class TrayController {
  private readonly client: TrayDaemonClient;
  private readonly adapter: NativeHostTrayAdapter;
  private readonly store: TrayStateStore;
  private readonly openUrl?: (url: string) => void | Promise<void>;
  private readonly onQuit?: () => void;
  private readonly onError?: (message: string) => void;

  private unsubscribeState: (() => void) | null = null;
  private refreshInFlight: Promise<TrayState> | null = null;
  private refreshQueued = false;
  private stopped = false;

  public constructor(options: TrayControllerOptions) {
    this.client = options.client;
    this.adapter = options.adapter;
    this.store = options.store ?? new TrayStateStore();
    this.openUrl = options.openUrl;
    this.onQuit = options.onQuit;
    this.onError = options.onError;

    this.adapter.onAction?.((action) => this.handleAction(action));
  }

  public getState(): TrayState {
    return this.store.getState();
  }

  public getMenuModel(): TrayMenuModel {
    return buildTrayMenuModel(this.store.getState());
  }

  public async start(options?: { watch?: boolean }): Promise<TrayMenuModel> {
    this.stopped = false;
    await this.refresh();
    const initialMenu = buildTrayMenuModel(this.store.getState());
    await this.adapter.render(initialMenu);

    if (!this.unsubscribeState && !this.stopped) {
      this.unsubscribeState = this.store.subscribe((state) => {
        void this.adapter.render(buildTrayMenuModel(state));
      });
    }

    if (options?.watch && !this.stopped) {
      this.client.startEventStream();
    }
    return initialMenu;
  }

  public async refresh(): Promise<TrayState> {
    if (this.stopped) {
      return this.store.getState();
    }
    if (this.refreshInFlight) {
      this.refreshQueued = true;
      return this.refreshInFlight;
    }

    this.refreshInFlight = (async () => {
      try {
        const snapshot = await this.client.fetchSnapshot();
        return this.store.applySnapshot(snapshot);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Daemon unreachable";
        this.onError?.(message);
        return this.store.markOffline(message);
      } finally {
        this.refreshInFlight = null;
        if (this.refreshQueued && !this.stopped) {
          this.refreshQueued = false;
          void this.refresh();
        }
      }
    })();

    return this.refreshInFlight;
  }

  public handleSseStateChange(sseState: TrayState["sseState"]): void {
    this.store.setSseState(sseState);
  }

  public async handleAction(action: TrayMenuAction): Promise<void> {
    try {
      switch (action.type) {
        case "pause_all":
          await this.client.setPaused(true);
          await this.refresh();
          return;
        case "resume_agents":
          await this.client.setPaused(false);
          await this.refresh();
          return;
        case "launch_profile":
          await this.client.launchProfile(action.profileId);
          await this.refresh();
          return;
        case "stop_profile": {
          // Defense-in-depth: never stop unmanaged external browser profiles even if invoked directly.
          const profile = this.store.getState().profiles.find((entry) => entry.id === action.profileId);
          if (profile?.unmanaged) {
            this.onError?.(`Refusing to stop unmanaged external profile "${action.profileId}"`);
            return;
          }
          await this.client.stopProfile(action.profileId);
          await this.refresh();
          return;
        }
        case "open_portal":
        case "open_notifications":
        case "watch_profile": {
          const parsed = new URL(action.url);
          assertLoopbackBaseUrl(parsed.origin);
          if (this.openUrl) {
            await this.openUrl(parsed.toString());
          } else if (this.adapter.openExternalUrl) {
            await this.adapter.openExternalUrl(parsed.toString());
          }
          return;
        }
        case "quit_tray":
          // Intentionally leaves the HansOnHub daemon and all browser profiles running.
          await this.stop();
          this.onQuit?.();
          return;
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Tray action failed";
      this.onError?.(message);
    }
  }

  /**
   * Stops only the tray companion (SSE stream, polling timers, adapter).
   * Never stops the HansOnHub daemon or any running browser profile.
   */
  public async stop(): Promise<void> {
    this.stopped = true;
    this.refreshQueued = false;
    this.client.stop();
    if (this.unsubscribeState) {
      this.unsubscribeState();
      this.unsubscribeState = null;
    }
    await this.adapter.dispose();
  }
}

export function createWiredTrayController(options: {
  homeDir?: string;
  fetchImpl?: typeof fetch;
  adapter: NativeHostTrayAdapter;
  openUrl?: (url: string) => void | Promise<void>;
  onQuit?: () => void;
  onError?: (message: string) => void;
  requestTimeoutMs?: number;
  sseReconnectBaseMs?: number;
  sseReconnectMaxMs?: number;
  pollFallbackIntervalMs?: number;
}): { controller: TrayController; client: TrayDaemonClient; store: TrayStateStore } {
  const store = new TrayStateStore();
  let controllerRef: TrayController | null = null;

  const client = new TrayDaemonClient({
    homeDir: options.homeDir,
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
    sseReconnectBaseMs: options.sseReconnectBaseMs,
    sseReconnectMaxMs: options.sseReconnectMaxMs,
    pollFallbackIntervalMs: options.pollFallbackIntervalMs,
    onEvent: () => {
      void controllerRef?.refresh();
    },
    onPollTick: () => {
      void controllerRef?.refresh();
    },
    onConnectionStateChange: (sseState) => {
      controllerRef?.handleSseStateChange(sseState);
    },
    onSseError: (message) => {
      options.onError?.(message);
    },
  });

  const controller = new TrayController({
    client,
    store,
    adapter: options.adapter,
    openUrl: options.openUrl,
    onQuit: options.onQuit,
    onError: options.onError,
  });
  controllerRef = controller;

  return { controller, client, store };
}
