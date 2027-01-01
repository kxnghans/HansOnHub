import {
  ADMIN_TOKEN_HEADER,
  assertLoopbackBaseUrl,
  asNumber,
  asRecord,
  asString,
  computeBackoffDelayMs,
  DaemonClientError,
  discoverDaemon,
  parseProfiles,
  parseRelayStatus,
  parseVaultSummaries,
  redactSecret,
  resolveDefaultHansonHome,
  type DaemonClientErrorCode,
} from "./daemon-discovery.ts";
import type {
  DaemonDiscoveryInfo,
  DaemonStatusSnapshot,
  SseConnectionState,
  TrayEventUpdate,
} from "./types.ts";

export {
  ADMIN_TOKEN_HEADER, assertLoopbackBaseUrl, computeBackoffDelayMs, DaemonClientError,
  discoverDaemon, redactSecret, resolveDefaultHansonHome, type DaemonClientErrorCode,
};

const SAFE_PROFILE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_SSE_RECONNECT_BASE_MS = 500;
const DEFAULT_SSE_RECONNECT_MAX_MS = 15_000;
const DEFAULT_POLL_FALLBACK_INTERVAL_MS = 5_000;
const MAX_BACKOFF_EXPONENT = 10;

export interface TrayDaemonClientOptions {
  homeDir?: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  sseReconnectBaseMs?: number;
  sseReconnectMaxMs?: number;
  pollFallbackIntervalMs?: number;
  onEvent?: (event: TrayEventUpdate) => void;
  onConnectionStateChange?: (state: SseConnectionState) => void;
  onPollTick?: () => void;
  onSseError?: (message: string) => void;
}

export class TrayDaemonClient {
  private readonly homeDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly sseReconnectBaseMs: number;
  private readonly sseReconnectMaxMs: number;
  private readonly pollFallbackIntervalMs: number;
  private readonly onEvent?: (event: TrayEventUpdate) => void;
  private readonly onConnectionStateChange?: (state: SseConnectionState) => void;
  private readonly onPollTick?: () => void;
  private readonly onSseError?: (message: string) => void;

  private connectionState: SseConnectionState = "idle";
  private sseAbort: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private backoffAttempt = 0;
  private streamRunning = false;
  private lastKnownBaseUrl: string | null = null;

  public constructor(options: TrayDaemonClientOptions = {}) {
    this.homeDir = options.homeDir ?? resolveDefaultHansonHome();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.sseReconnectBaseMs = options.sseReconnectBaseMs ?? DEFAULT_SSE_RECONNECT_BASE_MS;
    this.sseReconnectMaxMs = options.sseReconnectMaxMs ?? DEFAULT_SSE_RECONNECT_MAX_MS;
    this.pollFallbackIntervalMs = options.pollFallbackIntervalMs ?? DEFAULT_POLL_FALLBACK_INTERVAL_MS;
    this.onEvent = options.onEvent;
    this.onConnectionStateChange = options.onConnectionStateChange;
    this.onPollTick = options.onPollTick;
    this.onSseError = options.onSseError;
  }

  public getConnectionState(): SseConnectionState { return this.connectionState; }
  public getBackoffAttempt(): number { return this.backoffAttempt; }

  public getPortalUrl(params?: Record<string, string>): string | null {
    if (!this.lastKnownBaseUrl) {
      return null;
    }
    const safeBase = assertLoopbackBaseUrl(this.lastKnownBaseUrl);
    if (!params || Object.keys(params).length === 0) {
      return `${safeBase}/`;
    }
    const url = new URL(`${safeBase}/`);
    for (const [key, value] of Object.entries(params)) {
      if (key.toLowerCase().includes("token") || key.toLowerCase().includes("secret")) {
        continue;
      }
      url.searchParams.set(key, value);
    }
    return url.toString();
  }

  public async fetchSnapshot(): Promise<DaemonStatusSnapshot> {
    const info = await this.verifiedDaemon();
    const [statusRaw, profilesRaw, challengesRaw] = await Promise.all([
      this.requestJson(info, "/api/status?includePeers=0", { method: "GET" }),
      this.requestJson(info, "/api/profiles", { method: "GET" }),
      this.requestJson(info, "/api/challenges", { method: "GET" }).catch((err: unknown) => {
        if (err instanceof DaemonClientError && (err.status === 404 || err.status === 501)) {
          return { challenges: [] };
        }
        throw err;
      }),
    ]);

    const status = asRecord(statusRaw);
    const profiles = parseProfiles(asRecord(profilesRaw)?.profiles);
    const challenges = asRecord(challengesRaw)?.challenges;
    const activeCount = profiles.filter((profile) => profile.browserRunning).length;

    return {
      baseUrl: info.baseUrl,
      version: asString(status?.version, info.version),
      nodeName: asString(status?.nodeName, "local"),
      pid: asNumber(status?.pid, info.pid),
      paused: status?.paused === true,
      profilesCount: asNumber(status?.profilesCount, profiles.length),
      activeBrowsersCount: asNumber(status?.activeBrowsersCount, activeCount),
      pendingApprovalsCount: asNumber(status?.pendingApprovalsCount, 0),
      pendingChallengesCount: Array.isArray(challenges) ? challenges.length : 0,
      profiles,
      relay: parseRelayStatus(status?.relay),
      detectedVaults: parseVaultSummaries(status?.detectedVaults),
      fetchedAt: new Date().toISOString(),
    };
  }

  public async setPaused(paused: boolean): Promise<{ paused: boolean }> {
    const raw = await this.requestJson(await this.verifiedDaemon(), "/api/pause", {
      method: "POST",
      body: JSON.stringify({ paused }),
    });
    return { paused: asRecord(raw)?.paused === true };
  }

  public async launchProfile(profileId: string): Promise<void> {
    const safeId = this.assertProfileId(profileId);
    await this.requestJson(await this.verifiedDaemon(), `/api/profiles/${encodeURIComponent(safeId)}/launch`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  public async stopProfile(profileId: string): Promise<{ stopped: boolean }> {
    const safeId = this.assertProfileId(profileId);
    const raw = await this.requestJson(
      await this.verifiedDaemon(),
      `/api/profiles/${encodeURIComponent(safeId)}/stop`,
      { method: "POST", body: JSON.stringify({}) },
    );
    return { stopped: asRecord(raw)?.stopped === true };
  }

  public startEventStream(): void {
    if (this.streamRunning) {
      return;
    }
    this.streamRunning = true;
    this.backoffAttempt = 0;
    this.openEventStreamLoop();
  }

  public stop(): void {
    this.streamRunning = false;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPollingFallback();
    this.sseAbort?.abort();
    this.sseAbort = null;
    this.setConnectionState("stopped");
  }

  private async verifiedDaemon(signal?: AbortSignal): Promise<DaemonDiscoveryInfo> {
    const info = discoverDaemon(this.homeDir);
    const timeout = AbortSignal.timeout(this.requestTimeoutMs);
    const health = await this.fetchImpl(`${assertLoopbackBaseUrl(info.baseUrl)}/api/health`, {
      redirect: "error", signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    }).catch(() => null);
    const data = health?.ok ? asRecord(await health.json().catch(() => null)) : null;
    if (!info.instanceId || data?.ok !== true || data.service !== "hansonhub" || data.instanceId !== info.instanceId) {
      throw new DaemonClientError("UNAVAILABLE", "Could not verify the local daemon instance");
    }
    this.lastKnownBaseUrl = info.baseUrl;
    return info;
  }

  private assertProfileId(profileId: string): string {
    if (!SAFE_PROFILE_ID_RE.test(profileId)) throw new DaemonClientError("INVALID_PROFILE_ID", "Invalid profile identifier");
    return profileId;
  }

  private async requestJson(info: DaemonDiscoveryInfo, route: string, init: RequestInit): Promise<unknown> {
    const targetUrl = `${assertLoopbackBaseUrl(info.baseUrl)}${route}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    const headers: Record<string, string> = {
      Accept: "application/json",
      [ADMIN_TOKEN_HEADER]: info.adminToken,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    };

    try {
      const response = await this.fetchImpl(targetUrl, { ...init, headers, redirect: "error", signal: controller.signal });
      if (!response.ok) {
        const text = redactSecret((await response.text().catch(() => "")).slice(0, 200), info.adminToken);
        throw new DaemonClientError(
          "REQUEST_FAILED",
          text ? `Daemon request ${route} failed (${response.status}): ${text}` : `Daemon request ${route} failed (${response.status})`,
          response.status,
        );
      }
      return await response.json();
    } catch (err: unknown) {
      if (err instanceof DaemonClientError) {
        throw err;
      }
      throw new DaemonClientError("UNAVAILABLE", redactSecret(err instanceof Error ? err.message : "Network error", info.adminToken));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private openEventStreamLoop(): void {
    if (!this.streamRunning) {
      return;
    }
    this.setConnectionState("connecting");
    const controller = new AbortController();
    this.sseAbort = controller;
    void this.consumeSse(controller);
  }

  private async consumeSse(controller: AbortController): Promise<void> {
    let info: DaemonDiscoveryInfo | undefined;
    try {
      info = await this.verifiedDaemon(controller.signal);
      const response = await this.fetchImpl(`${assertLoopbackBaseUrl(info.baseUrl)}/api/events`, {
        redirect: "error",
        method: "GET",
        headers: { Accept: "text/event-stream", [ADMIN_TOKEN_HEADER]: info.adminToken },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new DaemonClientError("UNAVAILABLE", `SSE stream unavailable (${response.status})`, response.status);
      }
      this.backoffAttempt = 0;
      this.stopPollingFallback();
      this.setConnectionState("connected");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let eventName = "";
      let dataLines: string[] = [];

      while (this.streamRunning && !controller.signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        buffer += decoder.decode(chunk.value, { stream: true });
        let newlineIdx = buffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).replace(/\r$/, "");
          buffer = buffer.slice(newlineIdx + 1);
          newlineIdx = buffer.indexOf("\n");
          if (line === "") {
            if (eventName === "notification_update" && dataLines.length > 0) {
              this.emitSsePayload(dataLines.join("\n"));
            }
            eventName = "";
            dataLines = [];
          } else if (line.startsWith("event:")) {
            eventName = line.slice("event:".length).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice("data:".length).trim());
          }
        }
      }
      if (this.streamRunning && !controller.signal.aborted) {
        this.handleStreamFailure("SSE stream closed by daemon", info.adminToken);
      }
    } catch (err: unknown) {
      if (this.streamRunning && !controller.signal.aborted) {
        this.handleStreamFailure(err instanceof Error ? err.message : "SSE connection failed", info?.adminToken);
      }
    } finally {
      if (this.sseAbort === controller) {
        this.sseAbort = null;
      }
    }
  }

  private emitSsePayload(rawJson: string): void {
    try {
      const parsed = asRecord(JSON.parse(rawJson));
      if (parsed) {
        this.onEvent?.({ kind: asString(parsed.kind, "status"), ts: asNumber(parsed.ts, Date.now()) });
      }
    } catch {
      // Ignore malformed SSE event payloads rather than tearing down the stream.
    }
  }

  private handleStreamFailure(message: string, secret?: string): void {
    this.onSseError?.(redactSecret(message, secret));
    this.setConnectionState("polling_fallback");
    if (this.pollTimer === null && this.streamRunning) {
      this.pollTimer = setInterval(() => {
        if (this.streamRunning) {
          this.onPollTick?.();
        }
      }, this.pollFallbackIntervalMs);
      this.pollTimer.unref?.();
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
    }
    const delayMs = computeBackoffDelayMs(this.backoffAttempt, this.sseReconnectBaseMs, this.sseReconnectMaxMs);
    this.backoffAttempt = Math.min(this.backoffAttempt + 1, MAX_BACKOFF_EXPONENT);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openEventStreamLoop();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private stopPollingFallback(): void {
    if (this.pollTimer !== null) { clearInterval(this.pollTimer); this.pollTimer = null; }
  }

  private setConnectionState(next: SseConnectionState): void {
    if (this.connectionState !== next) { this.connectionState = next; this.onConnectionStateChange?.(next); }
  }
}
