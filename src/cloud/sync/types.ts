import type { Controls } from "../../contracts/controls";
import type { CloudMetadataSnapshot } from "../../contracts/cloud";
import type { RawControlPlaneSnapshotInput } from "../sanitizer";

export const DEFAULT_CLOUD_TIMEOUT_MS = 5_000;
export const VAULT_BINDINGS_PAGE_SIZE = 200;
export const MAX_VAULT_PULL_PAGES = 50;

export interface SupabaseControlPlaneClientOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface PushSnapshotResult {
  synced: boolean;
  skipped: boolean;
  mode: "guest" | "connected";
  syncedAt: string | null;
  counts: {
    profiles: number;
    policies: number;
    approvals: number;
    auditEvents: number;
    blockedOrigins?: number;
  };
  pruneOk?: boolean;
  pruneError?: string | null;
  pruneStaleSeq?: number;
}

export interface AccountVaultBindingPayload {
  id: string;
  profile_scope: string;
  origin: string;
  kind: "login" | "secret";
  flow: "heuristic" | "google";
  provider_hint?: string | null;
  username?: string | null;
  label?: string | null;
  secret_key: string;
  totp_key?: string | null;
  project_id?: string | null;
  environment?: string | null;
  folder?: string | null;
  requires_confirmation?: boolean;
  revoked_at?: string | null;
}

export type PullAccountVaultBindingsResult =
  | {
      ok: true;
      authoritative: true;
      bindings: AccountVaultBindingPayload[];
      revokedIds: string[];
      hasMore: boolean;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
    };

export type PushAccountVaultBindingsResult =
  | {
      ok: true;
      received: number;
      upserted: number;
      pages: number;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
      status?: number;
    };

export type RevokeAccountVaultBindingsResult =
  | {
      ok: true;
      revoked: number;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
      status?: number;
    };

export interface AccountSyncStateResult {
  controlState?: { controls: Controls; revision: number; applied: number };
  hubControlsState?: { hub: Controls["hub"]; revision: number };
  nodesPaused: boolean | null;
  pairingTokenExpiresAt: string | null;
  keepAwake: boolean | null;
  agentAutoApprove?: boolean;
  agentAutoApproveExpiresAt?: string | null;
  headlessMode?: boolean;
  profileSyncSeq?: number;
  accountVaultBindingsV2?: boolean;
}

export type HeartbeatSnapshotInput = Pick<
  CloudMetadataSnapshot,
  | "nodeId"
  | "nodeName"
  | "platform"
  | "daemonVersion"
  | "status"
  | "syncedAt"
  | "detectedVaults"
  | "detectedPayments"
>;

export type RawHeartbeatInput = Pick<
  RawControlPlaneSnapshotInput,
  | "nodeId"
  | "nodeName"
  | "platform"
  | "daemonVersion"
  | "status"
  | "syncedAt"
  | "detectedVaults"
  | "detectedPayments"
>;

export interface CloudCapabilities {
  supportsPortalMetadata: boolean;
  supportsProfileSyncPrune: boolean;
  supportsAccountVaultBindings: boolean;
  supportsAccountVaultBindingsV2: boolean;
  supportsNotificationsV2: boolean;
  supportsProfileRuntimeState: boolean;
  supportsRuntimeStreamMetadata: boolean;
}

export interface CloudRequestInit {
  method: "GET" | "POST" | "PATCH";
  accessToken?: string;
  body?: unknown;
  prefer?: string;
  expectJson?: boolean;
}

export interface CloudRequestResult {
  response: Response;
  json?: unknown;
}
