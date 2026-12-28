import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Badge } from "@hansonhub/ui/components/Badge";
import { Button } from "@hansonhub/ui/components/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@hansonhub/ui/components/Card";
import { Input } from "@hansonhub/ui/components/Input";
import { Select } from "@hansonhub/ui/components/Select";
import { OsIdentityIcon, PortalIcon, resolveOsIdentity } from "../components/Icons";
import { ClientBadge } from "../components/ClientBadge";
import { SignInCardContent, type SignInFormProps } from "../components/SignInScreen";
import type { PortalAdapter, PortalNode } from "../types";
import {
  buildOAuthRedirectUrl,
  clearPendingOAuthRequest,
  isSafeUnverifiedDenyRedirectUri,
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
  signInProps?: SignInFormProps;
  searchParams?: URLSearchParams;
  onRequireSignIn?: () => void;
  onRedirect?: (url: string) => void;
  onCancelToWorkspace?: () => void;
  onOpenPairDevice?: () => void;
}

function formatClientDisplayName(clientId: string): string {
  const lower = clientId.toLowerCase();
  if (lower.includes("claude-code") || lower.includes("claude code")) return "Claude Code";
  if (lower.includes("claude")) return "Claude Desktop";
  if (lower.includes("cursor")) return "Cursor IDE";
  if (lower.includes("t3")) return "T3 Code";
  if (lower.includes("executor")) return "Executor";
  if (lower.includes("antigravity")) return "Antigravity";
  if (lower.includes("muse")) return "Muse";
  if (lower.includes("vscode") || lower.includes("vs-code")) return "VS Code";
  if (lower.includes("windsurf")) return "Windsurf";
  if (lower.includes("gemini")) return "Gemini CLI";
  if (lower.includes("codex")) return "Codex CLI";
  if (lower === "demo") return "Local MCP Client";
  return clientId;
}

export function OAuthConsentView({
  adapter,
  nodes,
  requiresSignIn,
  signInProps,
  searchParams,
  onRequireSignIn,
  onRedirect,
  onCancelToWorkspace,
  onOpenPairDevice,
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
      <section className="page-stack" aria-label="Authorize MCP Client">
        <div className="page-head auth-page-head">
          <div>
            <h1 className="page-title">Authorize MCP Client</h1>
            <p className="page-sub">
              Start from your MCP client using{" "}
              <code className="font-mono text-ink">https://relay.hansonhub.dev/mcp</code>.
            </p>
          </div>
        </div>

        <Card heroGrid className="p-6 sm:p-7">
          <CardHeader className="pb-5">
            <CardTitle className="text-[18px]">Restart from your MCP client</CardTitle>
            <CardDescription>
              This authorization link is incomplete or expired.
            </CardDescription>
          </CardHeader>

          <CardContent className="gap-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                onClick={() => {
                  if (onCancelToWorkspace) {
                    onCancelToWorkspace();
                  } else if (typeof window !== "undefined") {
                    window.location.assign("/portal/");
                  }
                }}
              >
                <PortalIcon name="monitor" size={15} />
                <span>Open Control Portal</span>
              </Button>
              <a
                href="/docs"
                className="inline-flex h-[38px] min-h-[38px] items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-line-strong bg-surface-alt px-3.5 text-[13.5px] font-semibold text-ink transition-[background-color,border-color] duration-150 hover:bg-surface-hover"
              >
                <PortalIcon name="terminal" size={15} />
                <span>Quick start</span>
              </a>
            </div>

            <div className="border-t border-line pt-4">
              <p className="m-0 mb-2.5 text-[12.5px] font-semibold text-ink-muted">
                Validation Detail
              </p>
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-[var(--radius-sm)] border border-warm/40 bg-warm-wash px-3.5 py-2.5 text-[13px] text-warm"
              >
                <PortalIcon name="alert" size={15} className="shrink-0" />
                <span>{parsedResult.error}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>
    );
  }

  const req: PendingOAuthRequest = parsedResult.request;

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
    if (isSafeUnverifiedDenyRedirectUri(req.redirectUri)) {
      performRedirect(
        buildOAuthRedirectUrl(req.redirectUri, {
          error: "access_denied",
          errorDescription: "Operator denied access.",
          state: req.state || undefined,
        })
      );
      return;
    }
    onCancelToWorkspace?.();
  };

  const subtitle = requiresSignIn
    ? "Sign in to select a paired workstation for this OAuth 2.1 request."
    : "Confirm which paired device this AI client can reach through HansOnHub.";

  return (
    <section className="page-stack" aria-label="Authorize MCP Client">
      <div className="page-head auth-page-head">
        <div>
          <h1 className="page-title">Authorize MCP Client</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
      </div>

      <div className="auth-split-grid">
        <Card heroGrid className="p-6">
          <CardHeader className="pb-2">
            <CardTitle className="text-[18px]">Requesting client</CardTitle>
            <CardDescription>
              {requiresSignIn
                ? "Your OAuth parameters are preserved while you sign in."
                : "Review the client identity and redirect target before granting access."}
            </CardDescription>
          </CardHeader>

          <CardContent className="gap-0">
            <dl className="kv-list">
              <div className="kv-row">
                <dt className="kv-label">Client</dt>
                <dd className="kv-value">
                  <ClientBadge
                    client={req.clientId}
                    label={formatClientDisplayName(req.clientId)}
                    size="sm"
                  />
                </dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">Client ID</dt>
                <dd className="kv-value font-mono text-[13px] font-semibold">{req.clientId}</dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">Redirect URI</dt>
                <dd className="kv-value font-mono text-[13px] font-semibold">{req.redirectUri}</dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">Scope</dt>
                <dd className="kv-value font-mono text-[13px] font-semibold">{req.scope}</dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">PKCE</dt>
                <dd className="kv-value">
                  <Badge tone="good" mono>
                    <PortalIcon name="shield" size={12} />
                    <span>{req.codeChallengeMethod} verified</span>
                  </Badge>
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        {requiresSignIn && signInProps ? (
          <Card heroGrid className="p-6 sm:p-7 gap-[18px]">
            <SignInCardContent
              {...signInProps}
              title="Sign in to authorize"
              subtitle="Sign in to continue to your Control Portal."
              footnote="Cookies stay on your machine. Website sign-ins stay local."
            />
          </Card>
        ) : (
          <Card heroGrid className="p-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-[18px]">Authorize access</CardTitle>
              <CardDescription>
                Choose which paired workstation should handle requests from this client.
              </CardDescription>
            </CardHeader>

            <CardContent className="gap-4">
              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-danger/40 bg-danger-wash px-3 py-2 text-[13px] text-danger"
                >
                  <PortalIcon name="alert" size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form className="flex flex-col gap-4" onSubmit={(e) => void handleApprove(e)}>
                <label className="field-group">
                  <span className="field-label">Client label</span>
                  <Input
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    maxLength={80}
                    required
                    disabled={busy}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label inline-flex items-center gap-1.5">
                    <span>Target device</span>
                    {(() => {
                      const selectedNode = activeNodes.find((n) => n.id === selectedNodeId);
                      if (!selectedNode) return null;
                      const os = resolveOsIdentity(selectedNode.platform);
                      return (
                        <span className="inline-flex items-center gap-1 text-ink-muted font-normal">
                          <OsIdentityIcon platform={selectedNode.platform} size={13} decorative />
                          <span>{os.id === "unknown" ? selectedNode.platform : os.label}</span>
                        </span>
                      );
                    })()}
                  </span>
                  {activeNodes.length > 0 ? (
                    <Select
                      value={selectedNodeId}
                      onChange={(e) => setSelectedNodeId(e.target.value)}
                      disabled={busy}
                    >
                      {activeNodes.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.name} ({node.id})
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <div className="flex flex-col gap-2.5 rounded-[var(--radius-sm)] border border-warm/40 bg-warm-wash p-3 text-[13px] text-warm">
                      <div className="flex items-start gap-2">
                        <PortalIcon name="alert" size={15} className="mt-0.5 shrink-0" />
                        <span>
                          No paired devices found. Run{" "}
                          <code className="font-mono font-semibold">hansonhub login</code> in your
                          terminal to pair a workstation first.
                        </span>
                      </div>
                      <div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            if (onOpenPairDevice) {
                              onOpenPairDevice();
                            } else if (typeof window !== "undefined") {
                              window.location.assign("/portal/pair");
                            }
                          }}
                        >
                          <OsIdentityIcon platform={undefined} size={14} decorative />
                          <span>Pair a device</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line pt-4">
                  <Button variant="dangerGhost" onClick={handleDeny} disabled={busy}>
                    Deny
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || activeNodes.length === 0}
                  >
                    <PortalIcon name="check" size={15} />
                    <span>{busy ? "Authorizing..." : "Approve & authorize"}</span>
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
