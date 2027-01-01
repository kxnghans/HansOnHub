import {
  validateSupabaseAnonKey,
  type CloudConfig,
  type CloudSyncStatus,
} from "../../contracts/cloud";
import { HansonError, SafeIdentifierSchema } from "../../contracts/schemas";
import { redactSensitiveValue } from "../../core/redaction";
import { buildCloudStatus, isPairingToken } from "../config";
import {
  DEFAULT_CLOUD_TIMEOUT_MS,
  type CloudCapabilities,
  type CloudRequestInit,
  type CloudRequestResult,
  type SupabaseControlPlaneClientOptions,
} from "./types";

/**
 * Redact any network error message before surfacing it to callers or logs so
 * Supabase anon keys, bearer JWTs, or response secrets never leak.
 */
export function formatRedactedError(err: unknown, secretsToScrub: readonly string[]): string {
  const rawMessage = err instanceof Error ? err.message : String(err);
  let scrubbed = rawMessage;
  for (const secret of secretsToScrub) {
    if (secret.length > 0) {
      scrubbed = scrubbed.split(secret).join("[REDACTED]");
    }
  }
  return redactSensitiveValue(scrubbed).slice(0, 240);
}

/** Throw UNAUTHORIZED or INTERNAL_ERROR for non-OK PostgREST responses. */
export function assertCloudResponseOk(response: Response, resourceLabel: string): void {
  if (!response.ok) {
    throw new HansonError(
      response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
      `Cloud sync failed for ${resourceLabel} (HTTP ${response.status})`
    );
  }
}

/** Validate a non-empty access token and return the trimmed value. */
export function requireAccessToken(accessToken: string): string {
  const trimmedToken = accessToken.trim();
  if (trimmedToken.length === 0) {
    throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
  }
  return trimmedToken;
}

/** Validate an optional caller-supplied nodeId against the configured node ID. */
export function resolveValidatedTargetNodeId(
  configuredNodeId: string,
  nodeId: string | undefined,
  label: string,
  options?: { parseIdentifier?: boolean }
): string {
  let targetNodeId = configuredNodeId;
  if (nodeId !== undefined) {
    if (options?.parseIdentifier) {
      const parsedNodeId = SafeIdentifierSchema.safeParse(nodeId);
      if (!parsedNodeId.success) {
        throw new HansonError("VALIDATION_ERROR", `Invalid nodeId for ${label}`);
      }
      targetNodeId = parsedNodeId.data;
    } else {
      targetNodeId = nodeId;
    }
  }
  if (targetNodeId !== configuredNodeId) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
    );
  }
  return targetNodeId;
}

/**
 * Bounded-timeout native-fetch transport for the opt-in Supabase control plane.
 * Enforces `redirect: "error"`, publishable-only keys, paired-node RPC routing,
 * deadline-bounded JSON body consumption, and negotiated capability flags.
 */
export class CloudHttpTransport {
  public readonly config: CloudConfig | null;
  public readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  // Negotiate with the paired endpoint before sending metadata that older schemas reject.
  public readonly capabilities: CloudCapabilities = {
    supportsPortalMetadata: false,
    supportsProfileSyncPrune: false,
    supportsAccountVaultBindings: false,
    supportsAccountVaultBindingsV2: false,
    supportsNotificationsV2: false,
    supportsProfileRuntimeState: false,
    supportsRuntimeStreamMetadata: false,
  };

  constructor(config: CloudConfig | null, options: SupabaseControlPlaneClientOptions = {}) {
    if (config !== null) {
      const keyError = validateSupabaseAnonKey(config.supabaseAnonKey);
      if (keyError !== null) {
        throw new HansonError("VALIDATION_ERROR", keyError);
      }
    }
    this.config = config;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Require a unique pairing-issued node ID before pushing snapshots or pulling approvals. */
  public requireConfiguredNodeId(): string {
    if (this.config === null) {
      throw new HansonError("VALIDATION_ERROR", "Cloud control plane is not configured (Guest Mode)");
    }
    if (this.config.nodeId === null) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "HANSONHUB_CLOUD_NODE_ID must be set to a unique pairing-issued node ID before syncing"
      );
    }
    return this.config.nodeId;
  }

  /**
   * Execute a single bounded-timeout HTTP request with redirect following disabled.
   * Keeps the abort deadline active through body consumption (or cancellation) so
   * stalled response streams cannot hang callers indefinitely.
   */
  public async request(pathAndQuery: string, init: CloudRequestInit): Promise<CloudRequestResult> {
    if (this.config === null) {
      throw new HansonError("VALIDATION_ERROR", "Cloud control plane is not configured (Guest Mode)");
    }

    const headers: Record<string, string> = {
      apikey: this.config.supabaseAnonKey,
      Accept: "application/json",
    };

    // Both transports use the same sanitized rows and response validators. The node
    // RPC accepts fixed operations, never a URL, filter, or operator bearer token.
    const paired = init.accessToken && isPairingToken(init.accessToken);
    let body = init.body;
    if (paired) {
      const table = pathAndQuery.split("?")[0]?.split("/").at(-1);
      body = {
        p_node_id: this.requireConfiguredNodeId(),
        p_token: init.accessToken,
        p_operation: `${init.method}/${table}`,
        p_data: init.body ?? null,
      };
      pathAndQuery = "/rest/v1/rpc/sync_paired_node";
    } else if (init.accessToken) {
      headers.Authorization = `Bearer ${init.accessToken}`;
    }
    if (!paired && init.prefer) {
      headers.Prefer = init.prefer;
    }

    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const secrets = init.accessToken
      ? [this.config.supabaseAnonKey, init.accessToken]
      : [this.config.supabaseAnonKey];

    try {
      const response = await this.fetchImpl(`${this.config.supabaseUrl}${pathAndQuery}`, {
        method: paired ? "POST" : init.method,
        headers,
        body: serializedBody,
        redirect: "error",
        signal: controller.signal,
      });

      // Guard against custom fetch mocks returning manual 3xx responses.
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new HansonError("FORBIDDEN", "Unexpected HTTP redirect from cloud endpoint");
      }

      if (init.expectJson && response.ok) {
        // Treat empty 201/204 responses without JSON bodies safely when callers inspect status.
        const contentLength = response.headers.get("content-length");
        const contentType = response.headers.get("content-type") ?? "";
        if (
          response.status === 204 ||
          (response.status === 201 && (contentLength === "0" || !contentType.includes("json")))
        ) {
          await response.body?.cancel().catch(() => undefined);
          return { response, json: undefined };
        }
        let parsedJson: unknown;
        try {
          parsedJson = await this.readJsonWithinDeadline(response, controller.signal);
        } catch (parseErr) {
          if (controller.signal.aborted) {
            throw new HansonError(
              "INTERNAL_ERROR",
              `Cloud request timed out after ${this.timeoutMs}ms`
            );
          }
          if (parseErr instanceof HansonError) {
            throw parseErr;
          }
          throw new HansonError("INTERNAL_ERROR", "Invalid JSON returned from cloud endpoint");
        }
        return { response, json: parsedJson };
      }

      await response.body?.cancel().catch(() => undefined);
      return { response };
    } catch (err) {
      if (err instanceof HansonError) {
        throw err;
      }
      const isTimeout =
        controller.signal.aborted || (err instanceof Error && err.name === "AbortError");
      const safeDetail = isTimeout
        ? `Cloud request timed out after ${this.timeoutMs}ms`
        : formatRedactedError(err, secrets);
      throw new HansonError("INTERNAL_ERROR", safeDetail);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Consume a JSON response body while racing against `signal` abort so stalled
   * bodies still respect `timeoutMs` even when a fetch runtime ignores abort after headers.
   */
  private async readJsonWithinDeadline(response: Response, signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) {
      await response.body?.cancel().catch(() => undefined);
      throw new HansonError("INTERNAL_ERROR", `Cloud request timed out after ${this.timeoutMs}ms`);
    }

    let onAbort: (() => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        void response.body?.cancel().catch(() => undefined);
        reject(new HansonError("INTERNAL_ERROR", `Cloud request timed out after ${this.timeoutMs}ms`));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });

    try {
      return await Promise.race([response.json(), abortPromise]);
    } finally {
      if (onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    }
  }

  /**
   * Check reachability and publishable/anon key acceptance via Supabase's `/auth/v1/health` endpoint.
   * Returns Guest Mode status immediately with ZERO network calls when unconfigured.
   */
  public async healthCheck(): Promise<CloudSyncStatus> {
    if (this.config === null) {
      return buildCloudStatus(null);
    }

    const startedAt = Date.now();
    try {
      const { response } = await this.request("/auth/v1/health", { method: "GET" });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (response.ok) {
        return buildCloudStatus(this.config, {
          reachable: true,
          latencyMs,
          lastError: null,
        });
      }
      return buildCloudStatus(this.config, {
        reachable: false,
        latencyMs,
        lastError: `Supabase endpoint returned HTTP ${response.status}`,
      });
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const safeError = formatRedactedError(err, [this.config.supabaseAnonKey]);
      return buildCloudStatus(this.config, {
        reachable: false,
        latencyMs,
        lastError: safeError,
      });
    }
  }
}
