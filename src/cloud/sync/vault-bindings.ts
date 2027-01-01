import { z } from "zod";
import { isPairingToken } from "../config";
import { chunkSnapshotItems } from "../sanitizer";
import {
  AccountVaultBindingRowSchema,
  AccountVaultBindingsPushAckSchema,
  AccountVaultBindingsRevokeAckSchema,
  AccountVaultBindingsWrapperSchema,
} from "./schemas";
import { formatRedactedError, type CloudHttpTransport } from "./transport";
import {
  MAX_VAULT_PULL_PAGES,
  VAULT_BINDINGS_PAGE_SIZE,
  type AccountVaultBindingPayload,
  type PullAccountVaultBindingsResult,
  type PushAccountVaultBindingsResult,
  type RevokeAccountVaultBindingsResult,
} from "./types";

/**
 * Pull non-secret account-level vault binding metadata (`0026`/`0027`) with pagination and
 * revocation tombstones. Never collapses HTTP, transport, or capability errors into `[]`.
 */
export async function pullAccountVaultBindings(
  transport: CloudHttpTransport,
  accessToken: string,
  options: { pageSize?: number } = {}
): Promise<PullAccountVaultBindingsResult> {
  if (transport.config === null || !transport.capabilities.supportsAccountVaultBindings) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings sync is not supported on this endpoint",
    };
  }
  const trimmedToken = accessToken.trim();
  if (!trimmedToken || !isPairingToken(trimmedToken)) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings sync requires a paired node credential",
    };
  }

  const pageSize = Math.max(
    1,
    Math.min(
      VAULT_BINDINGS_PAGE_SIZE,
      Math.floor(options.pageSize ?? VAULT_BINDINGS_PAGE_SIZE)
    )
  );
  const activeBindings: AccountVaultBindingPayload[] = [];
  const seenIds = new Set<string>();
  const revokedSet = new Set<string>();
  let offset = 0;
  let hasMore = false;

  for (let page = 0; page < MAX_VAULT_PULL_PAGES; page += 1) {
    let response: Response;
    let json: unknown;
    try {
      ({ response, json } = await transport.request("/rest/v1/account_vault_bindings", {
        method: "GET",
        accessToken: trimmedToken,
        body: {
          include_revoked: true,
          limit: pageSize,
          offset,
        },
        expectJson: true,
      }));
    } catch (err) {
      return {
        ok: false,
        error: `Account vault bindings pull failed: ${formatRedactedError(err, [
          transport.config.supabaseAnonKey,
          trimmedToken,
        ])}`,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        error: `Account vault bindings pull failed (HTTP ${response.status})`,
      };
    }

    let rows: Array<z.infer<typeof AccountVaultBindingRowSchema>>;
    let explicitHasMore: boolean | undefined;
    if (Array.isArray(json)) {
      const parsed = z.array(AccountVaultBindingRowSchema).safeParse(json);
      if (!parsed.success) {
        return {
          ok: false,
          error: "Unexpected account_vault_bindings payload from cloud",
        };
      }
      rows = parsed.data;
    } else {
      const parsedWrapper = AccountVaultBindingsWrapperSchema.safeParse(json);
      if (!parsedWrapper.success) {
        return {
          ok: false,
          error: "Unexpected account_vault_bindings payload from cloud",
        };
      }
      rows = parsedWrapper.data.bindings;
      explicitHasMore = parsedWrapper.data.has_more;
      for (const revokedId of parsedWrapper.data.revoked_ids ?? []) {
        revokedSet.add(revokedId);
      }
    }

    let newRowsOnPage = 0;
    for (const row of rows) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        newRowsOnPage += 1;
      } else {
        continue;
      }
      if (row.revoked_at) {
        revokedSet.add(row.id);
      } else {
        activeBindings.push(row);
      }
    }

    if (explicitHasMore === true && newRowsOnPage > 0) {
      offset += rows.length;
      hasMore = true;
      continue;
    }
    if (explicitHasMore === undefined && rows.length >= pageSize && newRowsOnPage > 0) {
      offset += rows.length;
      hasMore = page + 1 >= MAX_VAULT_PULL_PAGES;
      continue;
    }
    hasMore = explicitHasMore === true;
    break;
  }

  if (hasMore) {
    return {
      ok: false,
      error: "Account vault bindings pull exceeded page limit",
    };
  }

  return {
    ok: true,
    authoritative: true,
    bindings: activeBindings.filter((row) => !revokedSet.has(row.id)),
    revokedIds: [...revokedSet].sort(),
    hasMore: false,
  };
}

/**
 * Publish non-secret local vault binding metadata to the operator's HansOnHub account (`0026`/`0027`).
 * Chunks rows into pages of <=200 and validates HTTP status and `{ upserted, received? }` ack per page.
 */
export async function pushAccountVaultBindings(
  transport: CloudHttpTransport,
  accessToken: string,
  bindings: ReadonlyArray<AccountVaultBindingPayload>
): Promise<PushAccountVaultBindingsResult> {
  if (transport.config === null || !transport.capabilities.supportsAccountVaultBindings) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings sync is not supported on this endpoint",
    };
  }
  const trimmedToken = accessToken.trim();
  if (!trimmedToken || !isPairingToken(trimmedToken)) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings sync requires a paired node credential",
    };
  }
  if (bindings.length === 0) {
    return { ok: true, received: 0, upserted: 0, pages: 0 };
  }

  const chunks = chunkSnapshotItems(bindings, VAULT_BINDINGS_PAGE_SIZE);
  let totalReceived = 0;
  let totalUpserted = 0;

  for (const chunk of chunks) {
    let response: Response;
    let json: unknown;
    try {
      ({ response, json } = await transport.request("/rest/v1/account_vault_bindings", {
        method: "POST",
        accessToken: trimmedToken,
        body: chunk,
        expectJson: true,
      }));
    } catch (err) {
      return {
        ok: false,
        error: `Account vault bindings push failed: ${formatRedactedError(err, [
          transport.config.supabaseAnonKey,
          trimmedToken,
        ])}`,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `Account vault bindings push failed (HTTP ${response.status})`,
      };
    }

    if (json === undefined) {
      return {
        ok: false,
        error: "Missing account_vault_bindings acknowledgement from cloud",
      };
    }
    const parsedAck = AccountVaultBindingsPushAckSchema.safeParse(json);
    if (!parsedAck.success) {
      return {
        ok: false,
        error: "Invalid account_vault_bindings acknowledgement from cloud",
      };
    }
    const received = parsedAck.data.received ?? chunk.length;
    const skipped = parsedAck.data.skipped_unchanged_or_revoked ?? 0;
    const accounted = parsedAck.data.upserted + skipped;
    totalReceived += received;
    totalUpserted += parsedAck.data.upserted;
    if (received !== chunk.length || accounted < chunk.length) {
      return {
        ok: false,
        error: `Account vault bindings push acknowledged ${accounted}/${chunk.length} rows`,
      };
    }
  }

  return {
    ok: true,
    received: totalReceived,
    upserted: totalUpserted,
    pages: chunks.length,
  };
}

/**
 * Explicitly revoke superseded or removed account vault binding IDs (`0027`)
 * using `POST/account_vault_bindings_revoke`. Requires a JSON `{ revoked }` ack.
 */
export async function revokeAccountVaultBindings(
  transport: CloudHttpTransport,
  accessToken: string,
  ids: ReadonlyArray<string>
): Promise<RevokeAccountVaultBindingsResult> {
  if (
    transport.config === null ||
    !transport.capabilities.supportsAccountVaultBindings ||
    !transport.capabilities.supportsAccountVaultBindingsV2
  ) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings revocation is not supported on this endpoint",
    };
  }
  const trimmedToken = accessToken.trim();
  if (!trimmedToken || !isPairingToken(trimmedToken)) {
    return {
      ok: false,
      unsupported: true,
      error: "Account vault bindings revocation requires a paired node credential",
    };
  }
  const uniqueIds = [
    ...new Set(
      ids.filter(
        (id) =>
          typeof id === "string" && id.length >= 4 && id.length <= 128 && !/[\r\n\0]/.test(id)
      )
    ),
  ];
  if (uniqueIds.length === 0) {
    return { ok: true, revoked: 0 };
  }

  let totalRevoked = 0;
  for (const chunk of chunkSnapshotItems(uniqueIds, VAULT_BINDINGS_PAGE_SIZE)) {
    let response: Response;
    let json: unknown;
    try {
      ({ response, json } = await transport.request("/rest/v1/account_vault_bindings_revoke", {
        method: "POST",
        accessToken: trimmedToken,
        body: { ids: chunk },
        expectJson: true,
      }));
    } catch (err) {
      return {
        ok: false,
        error: `Account vault bindings revoke failed: ${formatRedactedError(err, [
          transport.config.supabaseAnonKey,
          trimmedToken,
        ])}`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `Account vault bindings revoke failed (HTTP ${response.status})`,
      };
    }
    if (json === undefined) {
      return {
        ok: false,
        error: "Missing account_vault_bindings_revoke acknowledgement from cloud",
      };
    }
    const parsedAck = AccountVaultBindingsRevokeAckSchema.safeParse(json);
    if (!parsedAck.success) {
      return {
        ok: false,
        error: "Invalid account_vault_bindings_revoke acknowledgement from cloud",
      };
    }
    totalRevoked += parsedAck.data.revoked;
  }

  return { ok: true, revoked: totalRevoked };
}
