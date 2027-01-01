import { z } from "zod";
import { PolicyEvaluator } from "../core/policy";
import { parseAllowedHostsList, readLocalConfig } from "../core/config-store";
import { HansonError, formatLoopbackUrl } from "../contracts/index.ts";
import { handleLocalFaviconRequest } from "./favicon-proxy";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_TOKEN_HEADER,
  buildAdminSessionCookie,
  buildClearedAdminSessionCookie,
  constantTimeTokenEquals,
  errorResponse,
  isAllowedAdminOriginHeader,
  isAllowedSecFetchSiteHeader,
  jsonResponse,
  parseCookieValue,
  readJsonBody,
} from "./http.ts";
import { ProfileLifecycleGate } from "./takeover-guard.ts";
import type { LocalNotificationEventKind } from "./event-bus";
import {
  JSON_MUTATION_ROUTES,
  createLoginSiteCache,
  parseInput,
  type AdminApiHandler,
  type AdminApiOptions,
  type AdminRouteContext,
} from "./admin-api/shared.ts";
import {
  createAdminStatusHelpers,
  handleStatusAndPeersRoutes,
} from "./admin-api/status-and-peers.ts";
import { handleProfileRoutes } from "./admin-api/profiles.ts";
import { handleTakeoverAndChallengeRoutes } from "./admin-api/takeover.ts";
import { handleClientsAndPoliciesRoutes } from "./admin-api/clients-and-policies.ts";
import { handleVaultRoutes } from "./admin-api/vaults.ts";
import { handleApprovalsAndPrivacyRoutes } from "./admin-api/approvals-and-privacy.ts";

export type { AdminApiHandler, AdminApiOptions } from "./admin-api/shared.ts";

const AuthSessionInputSchema = z.object({
  token: z.string().trim().min(1).optional(),
});

/**
 * Create the loopback-only Admin REST API router for the local Guest Dashboard and CLI.
 */
export function createAdminApiHandler(options: AdminApiOptions): AdminApiHandler {
  const {
    homeDir,
    version,
    getHost,
    getPort,
    getStartedAt,
    getAdminToken,
    getDashboardSessionSecret,
    store,
    browser,
    lifecycleGate: providedLifecycleGate,
    eventBus,
    onPendingRequestCreated,
  } = options;

  const lifecycleGate = providedLifecycleGate ?? new ProfileLifecycleGate();
  const vaultPluginPolicy = new PolicyEvaluator(store);
  const notifyChange = (kind: LocalNotificationEventKind) => {
    eventBus?.publish(kind);
    onPendingRequestCreated?.();
  };
  const cachedLoginSite = createLoginSiteCache(homeDir);

  const ctx: AdminRouteContext = {
    options,
    homeDir,
    version,
    getHost,
    getPort,
    getStartedAt,
    store,
    browser,
    lifecycleGate,
    vaultPluginPolicy,
    eventBus,
    notifyChange,
    cachedLoginSite,
  };
  const statusHelpers = createAdminStatusHelpers(ctx);

  // The CLI header carries the persistent admin token; the browser cookie carries only the
  // per-daemon session secret, so another service on a loopback port that receives the
  // host-scoped cookie never learns the reusable token.
  const isAdminAuthorized = (request: Request): boolean => {
    const headerToken = request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";
    if (headerToken && constantTimeTokenEquals(headerToken, getAdminToken())) {
      return true;
    }

    const cookieToken = parseCookieValue(request.headers.get("cookie"), ADMIN_COOKIE_NAME) ?? "";
    if (cookieToken && constantTimeTokenEquals(cookieToken, getDashboardSessionSecret())) {
      return true;
    }

    return false;
  };

  const handleRequest = async (request: Request, url: URL): Promise<Response> => {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    try {
      // Minimal unauthenticated liveness check for CLI startup probing.
      if (pathname === "/api/health" && method === "GET") {
        return jsonResponse({
          ok: true,
          service: "hansonhub",
          ...(options.instanceId ? { instanceId: options.instanceId } : {}),
        });
      }

      // Guard all mutating requests against cross-origin and cross-port loopback CSRF,
      // while permitting exact-origin HTTPS mutations from explicitly allowlisted remote hosts
      // (such as Tailscale Serve or a configured custom tunnel).
      if (method !== "GET" && method !== "HEAD") {
        const expectedHost = request.headers.get("host")?.trim() ?? null;
        const fallbackLoopbackOrigin = formatLoopbackUrl(getHost(), getPort());
        const allowedHostsRaw = readLocalConfig(homeDir).allowedHosts;
        const extraAllowedHosts = allowedHostsRaw
          ? new Set(parseAllowedHostsList(allowedHostsRaw))
          : undefined;
        const headerToken = request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";
        const hasValidHeaderToken =
          headerToken.length > 0 && constantTimeTokenEquals(headerToken, getAdminToken());
        const requireExactOrigin = !hasValidHeaderToken && pathname !== "/api/auth/session";

        if (
          !isAllowedSecFetchSiteHeader(request.headers.get("sec-fetch-site")) ||
          !isAllowedAdminOriginHeader(
            request.headers.get("origin"),
            expectedHost,
            fallbackLoopbackOrigin,
            extraAllowedHosts,
            requireExactOrigin,
          )
        ) {
          return jsonResponse(
            {
              error: {
                code: "FORBIDDEN",
                message: "Cross-origin or cross-port admin requests are not permitted",
              },
            },
            403,
          );
        }

        if (requireExactOrigin && JSON_MUTATION_ROUTES.has(`${method} ${pathname}`)) {
          const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
          if (!contentType.includes("application/json")) {
            return jsonResponse(
              {
                error: {
                  code: "FORBIDDEN",
                  message:
                    "Cookie-authenticated JSON mutations require application/json Content-Type",
                },
              },
              403,
            );
          }
        }
      }

      // Exchange admin bootstrap token for an HttpOnly SameSite=Strict cookie.
      if (pathname === "/api/auth/session" && method === "POST") {
        const rawBody = await readJsonBody(request, { allowEmpty: true });
        const parsed = parseInput(AuthSessionInputSchema, rawBody);
        const candidate = parsed.token ?? request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";

        if (!constantTimeTokenEquals(candidate, getAdminToken())) {
          store.appendAudit({
            action: "admin.auth.session",
            decision: "deny",
            reasonCode: "UNAUTHORIZED",
          });
          return jsonResponse(
            { error: { code: "UNAUTHORIZED", message: "Invalid admin token" } },
            401,
          );
        }

        store.appendAudit({
          action: "admin.auth.session",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ ok: true, authenticated: true }, 200, {
          "Set-Cookie": buildAdminSessionCookie(getDashboardSessionSecret()),
        });
      }

      if (pathname === "/api/auth/logout" && method === "POST") {
        return jsonResponse({ ok: true, authenticated: false }, 200, {
          "Set-Cookie": buildClearedAdminSessionCookie(),
        });
      }

      // All remaining /api/* endpoints require valid admin header or HttpOnly session cookie.
      if (!isAdminAuthorized(request)) {
        return jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Admin authentication required" } },
          401,
        );
      }

      // --- First-party anonymized site favicon proxy (Local Guest Console) ---
      if (pathname === "/api/favicon" && (method === "GET" || method === "HEAD")) {
        return handleLocalFaviconRequest(request, url);
      }

      // --- Live Local Notifications SSE Push ---
      if (pathname === "/api/events" && method === "GET") {
        if (!eventBus) {
          return jsonResponse(
            {
              error: {
                code: "BROWSER_UNAVAILABLE",
                message: "Local notification event stream unavailable",
              },
            },
            503,
          );
        }
        return eventBus.createEventStreamResponse(request.signal);
      }

      const routeHandlers = [
        () => handleStatusAndPeersRoutes(ctx, statusHelpers, request, url, method, pathname),
        () => handleTakeoverAndChallengeRoutes(ctx, request, url, method, pathname),
        () => handleProfileRoutes(ctx, statusHelpers, request, method, pathname),
        () => handleClientsAndPoliciesRoutes(ctx, request, url, method, pathname),
        () => handleVaultRoutes(ctx, request, url, method, pathname),
        () => handleApprovalsAndPrivacyRoutes(ctx, request, url, method, pathname),
      ];

      for (const invoke of routeHandlers) {
        const response = await invoke();
        if (response !== null) {
          return response;
        }
      }

      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: `Unknown API route: ${method} ${pathname}` } },
        404,
      );
    } catch (err) {
      if (err instanceof HansonError) {
        if (err.code === "SESSION_EXPIRED") {
          return jsonResponse({ error: { code: err.code, message: err.message } }, 410);
        }
        const reasonCode =
          typeof err.details?.reasonCode === "string" ? err.details.reasonCode : undefined;
        if (
          reasonCode === "WATCH_MODE_READ_ONLY" ||
          reasonCode === "TAKEOVER_ACTIVE" ||
          reasonCode === "PENDING_RECOVERY_REQUIRES_CONFIRM"
        ) {
          return jsonResponse(
            { error: { code: reasonCode, message: err.message, details: err.details } },
            409,
          );
        }
        if (reasonCode === "NODES_PAUSED") {
          return jsonResponse(
            { error: { code: "NODES_PAUSED", message: err.message, details: err.details } },
            503,
          );
        }
        if (reasonCode === "PROFILE_PROTECTED") {
          return jsonResponse(
            { error: { code: "PROFILE_PROTECTED", message: err.message, details: err.details } },
            403,
          );
        }
      }
      return errorResponse(err);
    }
  };

  return {
    handleRequest,
    isAdminAuthorized,
  };
}
