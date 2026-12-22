import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Badge } from "@hansonhub/ui/components/Badge";
import { Button } from "@hansonhub/ui/components/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@hansonhub/ui/components/Card";
import { Input } from "@hansonhub/ui/components/Input";
import { PortalIcon } from "@hansonhub/ui/icons";
import type { PortalAdapter, PortalNode } from "../types";
import {
  buildOAuthRedirectUrl,
  clearPendingOAuthRequest,
  loadPendingOAuthRequest,
  parseOAuthRequestFromParams,
  savePendingAuthReturn,
  savePendingOAuthRequest,
  type PendingOAuthRequest,
} from "../utils/auth-handoff";

export interface OAuthConsentViewProps {
  adapter: PortalAdapter;
  nodes: PortalNode[];
  requiresSignIn: boolean;
  searchParams?: URLSearchParams;
  onRequireSignIn?: () => void;
  onRedirect?: (url: string) => void;
  onCancelToWorkspace?: () => void;
}

export function OAuthConsentView({
  adapter,
  nodes,
  requiresSignIn,
  searchParams,
  onRequireSignIn,
  onRedirect,
  onCancelToWorkspace,
}: OAuthConsentViewProps) {
  const effectiveSearch = useMemo(() => {
    if (searchParams) return searchParams;
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, [searchParams]);

  const parsedResult = useMemo(() => {
    const hasQueryParams =
      effectiveSearch.has("client_id") ||
      effectiveSearch.has("redirect_uri") ||
      effectiveSearch.has("code_challenge");
    if (hasQueryParams) {
      return parseOAuthRequestFromParams(effectiveSearch);
    }
    const stored = loadPendingOAuthRequest();
    if (stored) {
      return { valid: true as const, request: stored };
    }
    return {
      valid: false as const,
      error: "No active MCP OAuth authorization request was found.",
    };
  }, [effectiveSearch]);

  const activeNodes = useMemo(
    () => nodes.filter((n) => n.status !== "revoked"),
    [nodes]
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string>(() => activeNodes[0]?.id ?? "");
  const [clientName, setClientName] = useState<string>(() =>
    parsedResult.valid ? parsedResult.request.clientId : ""
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedNodeId && activeNodes[0]?.id) {
      setSelectedNodeId(activeNodes[0].id);
    }
  }, [activeNodes, selectedNodeId]);

  useEffect(() => {
    if (parsedResult.valid && !clientName) {
      setClientName(parsedResult.request.clientId);
    }
  }, [parsedResult, clientName]);

  // Persist pending OAuth request across signed-out PKCE sign-in handoff.
  useEffect(() => {
    if (!parsedResult.valid) return;
    savePendingOAuthRequest(parsedResult.request);
    if (requiresSignIn) {
      const qs = effectiveSearch.toString();
      const base =
        typeof window !== "undefined" && window.location.pathname.startsWith("/portal")
          ? "/portal/oauth"
          : "/oauth";
      savePendingAuthReturn(qs ? `${base}?${qs}` : base);
      onRequireSignIn?.();
    }
  }, [parsedResult, requiresSignIn, effectiveSearch, onRequireSignIn]);

  const performRedirect = (url: string) => {
    if (onRedirect) {
      onRedirect(url);
      return;
    }
    if (typeof window !== "undefined") {
      window.location.assign(url);
    }
  };

  if (!parsedResult.valid) {
    return (
      <section className="mx-auto flex w-full max-w-lg flex-col gap-4 py-10">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <PortalIcon name="alert" size={16} className="text-danger" />
              <CardTitle>Invalid authorization request</CardTitle>
            </div>
            <CardDescription>{parsedResult.error}</CardDescription>
          </CardHeader>
          <CardContent>
            {onCancelToWorkspace && (
              <Button variant="secondary" onClick={onCancelToWorkspace}>
                Back to workspace
              </Button>
            )}
          </CardContent>
        </Card>
      </section>
    );
  }

  const req: PendingOAuthRequest = parsedResult.request;
  const redirectHost = (() => {
    try {
      return new URL(req.redirectUri).host || req.redirectUri;
    } catch {
      return req.redirectUri;
    }
  })();

  const handleApprove = async (event: FormEvent) => {
    event.preventDefault();
    if (!adapter.createOAuthAuthorizationCode) {
      setError("OAuth authorization is only available in the cloud portal.");
      return;
    }
    const cleanNodeId = selectedNodeId.trim();
    if (!cleanNodeId) {
      setError("Select a paired device before authorizing.");
      return;
    }
    const cleanLabel = clientName.trim() || req.clientId;
    if (cleanLabel.length > 80) {
      setError("Client label must be 80 characters or fewer.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const issued = await adapter.createOAuthAuthorizationCode({
        nodeId: cleanNodeId,
        oauthClientId: req.clientId,
        clientName: cleanLabel,
        redirectUri: req.redirectUri,
        codeChallenge: req.codeChallenge,
        scope: req.scope,
        previousToken: req.previousToken,
      });
      clearPendingOAuthRequest();
      performRedirect(
        buildOAuthRedirectUrl(req.redirectUri, {
          code: issued.code,
          state: req.state || undefined,
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not authorize MCP client.");
      setBusy(false);
    }
  };

  const handleDeny = () => {
    clearPendingOAuthRequest();
    performRedirect(
      buildOAuthRedirectUrl(req.redirectUri, {
        error: "access_denied",
        errorDescription: "Operator denied access.",
        state: req.state || undefined,
      })
    );
  };

  return (
    <section
      className="mx-auto flex w-full max-w-lg flex-col gap-4 py-8"
      aria-label="Authorize MCP Client"
    >
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PortalIcon name="shield" size={18} className="text-accent" />
              <CardTitle>Authorize MCP client</CardTitle>
            </div>
            <Badge tone="accent">PKCE {req.codeChallengeMethod}</Badge>
          </div>
          <CardDescription>
            Confirm which device this AI client can reach through HansOnHub.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-well p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-muted">Client ID</span>
              <code className="font-mono text-xs text-ink">{req.clientId}</code>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-muted">Redirect</span>
              <code className="font-mono text-xs text-ink">{redirectHost}</code>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-muted">Scope</span>
              <Badge tone="neutral">{req.scope}</Badge>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-danger/40 bg-danger-wash px-3 py-2 text-xs text-danger"
            >
              {error}
            </div>
          )}

          <form className="flex flex-col gap-3" onSubmit={(e) => void handleApprove(e)}>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-muted">
              <span>Client label</span>
              <Input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                maxLength={80}
                required
                disabled={busy}
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-muted">
              <span>Target device</span>
              {activeNodes.length > 0 ? (
                <select
                  className="flex h-9 w-full rounded-[var(--radius-sm)] border border-line-strong bg-well px-3 py-1.5 text-sm text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                  value={selectedNodeId}
                  onChange={(e) => setSelectedNodeId(e.target.value)}
                  disabled={busy}
                >
                  {activeNodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.name} ({node.id})
                    </option>
                  ))}
                </select>
              ) : (
                <p className="rounded-lg border border-warm/40 bg-warm-wash px-3 py-2 text-xs text-warm">
                  No paired devices found. Pair a device with <code>hansonhub login</code> first.
                </p>
              )}
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={handleDeny} disabled={busy}>
                Deny
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || activeNodes.length === 0}
              >
                {busy ? "Authorizing..." : "Approve & authorize"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
