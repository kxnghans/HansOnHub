import { loginCommand } from "../data/catalog";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge } from "@hansonhub/ui/components/Badge";
import { Button } from "@hansonhub/ui/components/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@hansonhub/ui/components/Card";
import { Input } from "@hansonhub/ui/components/Input";
import { OsIdentityIcon, PortalIcon, resolveOsIdentity } from "../components/Icons";
import { SignInCardContent, type SignInFormProps } from "../components/SignInScreen";
import type { DevicePairingDetails, PortalAdapter, PortalNode } from "../types";
import {
  clearPendingDevicePairCode,
  loadPendingDevicePairCode,
  normalizeDeviceUserCode,
  parseStrictDeviceUserCode,
  savePendingAuthReturn,
  savePendingDevicePairCode,
} from "../utils/auth-handoff";

export interface DevicePairViewProps {
  adapter: PortalAdapter;
  nodes?: PortalNode[];
  initialCode?: string;
  requiresSignIn: boolean;
  signInProps?: SignInFormProps;
  onRequireSignIn?: () => void;
  onRefresh?: () => void;
  onOpenDevice?: (nodeId: string) => void;
  onDone?: () => void;
}

function formatExpiryCountdown(expiresAt: string, nowMs: number): string {
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return "Unknown";
  const remaining = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (remaining === 0) return "Expired";
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function DevicePairView({
  adapter,
  nodes = [],
  initialCode,
  requiresSignIn,
  signInProps,
  onRequireSignIn,
  onRefresh,
  onOpenDevice,
  onDone,
}: DevicePairViewProps) {
  const strictInitialCode = parseStrictDeviceUserCode(initialCode);
  const invalidInitialCode = Boolean(initialCode?.trim()) && !strictInitialCode;

  const [codeInput, setCodeInput] = useState<string>(() => {
    if (strictInitialCode) return strictInitialCode;
    if (invalidInitialCode) return "";
    return loadPendingDevicePairCode() ?? "";
  });
  const [details, setDetails] = useState<DevicePairingDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [decision, setDecision] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState<string | null>(() =>
    invalidInitialCode
      ? "Invalid pairing code. Enter the 8-character code shown in your terminal (XXXX-XXXX)."
      : null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const pendingValidCode =
    strictInitialCode ?? (invalidInitialCode ? null : parseStrictDeviceUserCode(codeInput));

  // Persist valid ?code=... across signed-out PKCE sign-in handoff; never persist invalid URL codes.
  useEffect(() => {
    if (invalidInitialCode) {
      clearPendingDevicePairCode();
      return;
    }
    const normalized = strictInitialCode ?? parseStrictDeviceUserCode(codeInput);
    if (normalized) {
      savePendingDevicePairCode(normalized);
      if (requiresSignIn) {
        const base =
          typeof window !== "undefined" && window.location.pathname.startsWith("/portal")
            ? "/portal/pair"
            : "/pair";
        savePendingAuthReturn(`${base}?code=${encodeURIComponent(normalized)}`);
        onRequireSignIn?.();
      }
    }
  }, [invalidInitialCode, strictInitialCode, codeInput, requiresSignIn, onRequireSignIn]);

  // Live 1s expiry countdown while displaying verification card.
  useEffect(() => {
    if (!details || decision) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [details, decision]);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const approvalBaselineRef = useRef<{
    nodeId: string;
    wasOnline: boolean;
    lastSeenAt: string | null;
    pairingTokenExpiresAt: string | null;
  } | null>(null);

  const matchedNode = details ? nodes.find((n) => n.id === details.node_id && n.status !== "revoked") : undefined;
  const baseline =
    details && approvalBaselineRef.current?.nodeId === details.node_id ? approvalBaselineRef.current : null;
  const claimObserved = Boolean(
    matchedNode &&
      matchedNode.status === "online" &&
      (!baseline?.wasOnline ||
        (matchedNode.lastSeenAt && matchedNode.lastSeenAt !== baseline.lastSeenAt) ||
        (matchedNode.pairingTokenExpiresAt &&
          matchedNode.pairingTokenExpiresAt !== baseline.pairingTokenExpiresAt))
  );
  const approvedNodeOnline = claimObserved;

  // Poll Portal snapshot briefly after approval so the user sees the CLI claim & come online live.
  useEffect(() => {
    if (decision !== "approved" || !details || !onRefreshRef.current || approvedNodeOnline) return;
    let ticks = 0;
    onRefreshRef.current();
    const timer = window.setInterval(() => {
      ticks += 1;
      if (ticks > 18) {
        window.clearInterval(timer);
        return;
      }
      onRefreshRef.current?.();
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [decision, details?.node_id, approvedNodeOnline]);

  const performLookup = useCallback(
    async (rawCode: string) => {
      const normalized = parseStrictDeviceUserCode(rawCode);
      if (!normalized) {
        setError("Enter the 8-character pairing code shown in your terminal (XXXX-XXXX).");
        return;
      }
      if (!adapter.lookupDevicePair) {
        setError("Device pairing is only available in the cloud portal.");
        return;
      }
      setLoading(true);
      setError(null);
      setDetails(null);
      setDecision(null);
      try {
        const result = await adapter.lookupDevicePair(normalized);
        setDetails(result);
        setNowMs(Date.now());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not look up device pairing code.");
      } finally {
        setLoading(false);
      }
    },
    [adapter]
  );

  // Auto-lookup valid initial/stored code once signed in.
  useEffect(() => {
    if (requiresSignIn || invalidInitialCode) return;
    const candidate = strictInitialCode ?? loadPendingDevicePairCode();
    if (candidate && !details && !decision && !loading && !error) {
      void performLookup(candidate);
    }
  }, [requiresSignIn, invalidInitialCode, strictInitialCode, details, decision, loading, error, performLookup]);

  const handleLookupSubmit = (event: FormEvent) => {
    event.preventDefault();
    void performLookup(codeInput);
  };

  const handleApprove = async () => {
    if (!details || !adapter.approveDevicePair) return;
    setDeciding(true);
    setError(null);
    try {
      const existing = nodes.find((n) => n.id === details.node_id && n.status !== "revoked");
      approvalBaselineRef.current = {
        nodeId: details.node_id,
        wasOnline: existing?.status === "online",
        lastSeenAt: existing?.lastSeenAt ?? null,
        pairingTokenExpiresAt: existing?.pairingTokenExpiresAt ?? null,
      };
      await adapter.approveDevicePair(details.user_code);
      clearPendingDevicePairCode();
      setDecision("approved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve device.");
    } finally {
      setDeciding(false);
    }
  };

  const handleDeny = async () => {
    if (!details || !adapter.denyDevicePair) return;
    setDeciding(true);
    setError(null);
    try {
      await adapter.denyDevicePair(details.user_code);
      clearPendingDevicePairCode();
      setDecision("denied");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not deny device.");
    } finally {
      setDeciding(false);
    }
  };

  const isExpired = details ? Date.parse(details.expires_at) <= nowMs || details.status === "expired" : false;
  const isActionable = details !== null && details.status === "pending" && !isExpired;

  if (requiresSignIn && signInProps) {
    return (
      <section className="page-stack" aria-label="Pair a device">
        <div className="page-head auth-page-head">
          <div>
            <h1 className="page-title">Pair a device</h1>
            <p className="page-sub">
              Confirm the pairing code and workstation details from your terminal.
            </p>
          </div>
        </div>

        <div className="auth-split-grid">
          <Card heroGrid className="p-6">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-[18px]">Workstation pairing request</CardTitle>
                <Badge tone="neutral">
                  <OsIdentityIcon platform={details?.platform} size={12} decorative />
                  <span>Device Pairing</span>
                </Badge>
              </div>
              <CardDescription>
                Your pairing code is preserved while you sign in to verify this workstation.
              </CardDescription>
            </CardHeader>

            <CardContent className="gap-4">
              {pendingValidCode ? (
                <div className="flex flex-col gap-2 rounded-[var(--radius-sm)] border border-line-strong bg-well p-4 [box-shadow:var(--well-shadow)]">
                  <span className="text-[12.5px] font-semibold text-ink-muted">
                    Pending pairing code
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="font-mono text-[22px] font-bold tracking-[0.14em] text-ink tabular-nums">
                      {pendingValidCode}
                    </code>
                    <Badge tone="warm" mono>
                      <PortalIcon name="clock" size={12} />
                      <span>Awaiting sign-in</span>
                    </Badge>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 rounded-[var(--radius-sm)] border border-line-strong bg-well p-4 [box-shadow:var(--well-shadow)]">
                  <span className="text-[12.5px] font-semibold text-ink-muted">
                    Start from your terminal
                  </span>
                  <p className="m-0 text-[13.5px] leading-relaxed text-ink-muted">
                    Run the login command on the workstation you want to pair to receive an
                    8-character code:
                  </p>
                  <code className="rounded-[var(--radius-sm)] border border-line bg-surface-alt px-3 py-2 font-mono text-[13px] text-ink">
                    {loginCommand(signInProps?.auth.env ?? "prod")}
                  </code>
                </div>
              )}

              {invalidInitialCode && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-danger/40 bg-danger-wash px-3 py-2 text-[13px] text-danger"
                >
                  <PortalIcon name="alert" size={14} className="shrink-0" />
                  <span>Invalid pairing code in link. Check the 8-character code shown in your terminal (XXXX-XXXX).</span>
                </div>
              )}

              <div className="flex items-start gap-2.5 rounded-[var(--radius-sm)] border border-line bg-surface-alt p-3.5 text-[13px] leading-relaxed text-ink-muted">
                <PortalIcon name="alert" size={15} className="mt-0.5 shrink-0 text-warm" />
                <span>
                  After signing in, confirm the device name, OS, IP address, and location match the
                  computer running{" "}
                  <code className="font-mono text-ink">{loginCommand(signInProps?.auth.env ?? "prod")}</code>
                </span>
              </div>

              <p className="m-0 flex items-center gap-1.5 text-[12.5px] text-ink-muted">
                <PortalIcon name="shield" size={13} className="shrink-0 text-good" />
                <span>Only a revocable node credential is sent to your terminal.</span>
              </p>
            </CardContent>
          </Card>

          <Card heroGrid className="p-6 sm:p-7 gap-[18px]">
            <SignInCardContent
              {...signInProps}
              title="Sign in to pair"
              subtitle="Sign in to continue to your Control Portal."
              footnote="Website sign-ins are separate and happen on your device."
            />
          </Card>
        </div>
      </section>
    );
  }

  return (
    <section className="page-stack" aria-label="Pair a device">
      <div className="page-head auth-page-head">
        <div>
          <h1 className="page-title">Pair a device</h1>
          <p className="page-sub">
            Confirm the pairing code and workstation details from your terminal.
          </p>
        </div>
      </div>

      <div className="auth-split-grid is-single">
        <Card heroGrid className="p-6">
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="modal-icon-bay" aria-hidden="true">
                  <OsIdentityIcon platform={details?.platform} size={15} decorative />
                </span>
                <CardTitle className="text-[18px]">Verify workstation</CardTitle>
              </div>
              <Badge tone="neutral">
                <PortalIcon name="shield" size={12} />
                <span>Device Pairing</span>
              </Badge>
            </div>
            <CardDescription>
              Enter the 8-character code displayed by{" "}
              <code className="font-mono text-ink">{loginCommand(signInProps?.auth.env ?? "prod")}</code> to inspect the host
              before authorizing access.
            </CardDescription>
          </CardHeader>

          <CardContent className="gap-4">
            {decision === "approved" && details ? (
              <div className="flex flex-col gap-3.5 rounded-[var(--radius-sm)] border border-good/40 bg-good-wash p-5 text-[14px] text-ink">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-good">
                    <PortalIcon name="check" size={16} />
                    <span>{approvedNodeOnline ? "Device paired & online" : "Device approved"}</span>
                  </div>
                  <Badge tone={approvedNodeOnline ? "good" : matchedNode ? "neutral" : "warm"}>
                    <PortalIcon name={approvedNodeOnline ? "check" : "clock"} size={12} />
                    <span>
                      {approvedNodeOnline
                        ? "Online"
                        : matchedNode
                          ? "Registered · offline"
                          : "Waiting for CLI…"}
                    </span>
                  </Badge>
                </div>
                <p className="m-0 text-[13.5px] leading-relaxed text-ink-muted">
                  {approvedNodeOnline ? (
                    <>
                      <strong className="text-ink">{matchedNode?.name || details.node_name}</strong>{" "}
                      (<code className="font-mono text-ink">{details.node_id}</code>) claimed its
                      credential and is live in your Control Portal.
                    </>
                  ) : matchedNode ? (
                    <>
                      <strong className="text-ink">{matchedNode.name || details.node_name}</strong>{" "}
                      (<code className="font-mono text-ink">{details.node_id}</code>) is paired to
                      your account. Run <code className="font-mono text-ink">hansonhub up</code> on
                      that device if it isn’t running yet.
                    </>
                  ) : (
                    <>
                      Approval recorded for <strong className="text-ink">{details.node_name}</strong>{" "}
                      (<code className="font-mono text-ink">{details.node_id}</code>). Waiting for
                      the terminal running{" "}
                      <code className="font-mono text-ink">{loginCommand(signInProps?.auth.env ?? "prod")}</code>{" "}
                      to claim its pairing token…
                    </>
                  )}
                </p>
                {(onOpenDevice || onDone) && (
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {onOpenDevice && (
                      <Button variant="primary" onClick={() => onOpenDevice(details.node_id)}>
                        <span>View in Devices</span>
                      </Button>
                    )}
                    {onDone && (
                      <Button variant={onOpenDevice ? "secondary" : "primary"} onClick={onDone}>
                        <span>Open Workspace</span>
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : decision === "denied" && details ? (
              <div className="flex flex-col gap-3.5 rounded-[var(--radius-sm)] border border-danger/40 bg-danger-wash p-5 text-[14px] text-ink">
                <div className="flex items-center gap-2 font-semibold text-danger">
                  <PortalIcon name="close" size={16} />
                  <span>Pairing request denied</span>
                </div>
                <p className="m-0 text-[13.5px] leading-relaxed text-ink-muted">
                  Access was denied for <strong className="text-ink">{details.node_name}</strong>{" "}
                  (<code className="font-mono text-ink">{details.node_id}</code>). No credential
                  was sent to that terminal.
                </p>
                {onDone && (
                  <div className="pt-1">
                    <Button variant="secondary" onClick={onDone}>
                      <span>Open Workspace</span>
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <form className="flex items-end gap-2.5" onSubmit={handleLookupSubmit}>
                  <label className="field-group flex-1">
                    <span className="field-label">Pairing code</span>
                    <Input
                      value={codeInput}
                      onChange={(e) => {
                        const next = normalizeDeviceUserCode(e.target.value);
                        setCodeInput(next);
                        if (next && !parseStrictDeviceUserCode(next) && next.replace(/[^A-Z0-9]/g, "").length >= 8) {
                          setError("Enter the 8-character pairing code shown in your terminal (XXXX-XXXX).");
                        } else if (error) {
                          setError(null);
                        }
                      }}
                      placeholder="XXXX-XXXX"
                      autoComplete="off"
                      spellCheck={false}
                      className="font-mono text-[14px] tracking-[0.14em] tabular-nums"
                      disabled={loading || deciding}
                    />
                  </label>
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={loading || deciding || !parseStrictDeviceUserCode(codeInput)}
                  >
                    {loading ? "Checking..." : "Verify"}
                  </Button>
                </form>

                {error && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-danger/40 bg-danger-wash px-3 py-2 text-[13px] text-danger"
                  >
                    <PortalIcon name="alert" size={14} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {details && (
                  <div className="flex flex-col gap-3 rounded-[var(--radius-sm)] border border-line-strong bg-well p-4 [box-shadow:var(--well-shadow)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                      <span className="font-display text-[14.5px] font-semibold text-ink">
                        Verify host identity
                      </span>
                      <Badge tone={isExpired ? "danger" : isActionable ? "warm" : "neutral"} mono>
                        <PortalIcon name="clock" size={12} />
                        <span>
                          {isExpired
                            ? "Expired"
                            : isActionable
                              ? `Expires in ${formatExpiryCountdown(details.expires_at, nowMs)}`
                              : details.status}
                        </span>
                      </Badge>
                    </div>

                    <dl className="kv-list">
                      <div className="kv-row">
                        <dt className="kv-label">Code</dt>
                        <dd className="kv-value font-mono text-[13px] font-bold tracking-[0.06em] tabular-nums">
                          {details.user_code}
                        </dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">Device</dt>
                        <dd className="kv-value font-semibold">{details.node_name}</dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">Node ID</dt>
                        <dd className="kv-value font-mono text-[13px]">{details.node_id}</dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">OS / Platform</dt>
                        <dd className="kv-value inline-flex items-center gap-1.5">
                          <OsIdentityIcon platform={details.platform} size={14} decorative />
                          <span>
                            {(() => {
                              const os = resolveOsIdentity(details.platform);
                              return os.id === "unknown" ? details.platform : `${os.label} (${details.platform})`;
                            })()}
                          </span>
                        </dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">CLI Version</dt>
                        <dd className="kv-value font-mono text-[13px]">{details.daemon_version}</dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">IP Address</dt>
                        <dd className="kv-value font-mono text-[13px]">
                          {details.client_ip ?? "Unavailable"}
                        </dd>
                      </div>
                      <div className="kv-row">
                        <dt className="kv-label">Location</dt>
                        <dd className="kv-value">{details.client_geo ?? "Unavailable"}</dd>
                      </div>
                    </dl>

                    <div className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-warm/35 bg-warm-wash px-3 py-2.5 text-[12.5px] leading-relaxed text-warm">
                      <PortalIcon name="alert" size={14} className="mt-0.5 shrink-0" />
                      <span>
                        Only approve if this matches the computer and location where you ran{" "}
                        <code className="font-mono font-semibold">{loginCommand(signInProps?.auth.env ?? "prod")}</code>.
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line pt-3.5">
                      <Button
                        variant="dangerGhost"
                        onClick={() => void handleDeny()}
                        disabled={deciding || !isActionable}
                      >
                        Deny
                      </Button>
                      <Button
                        variant="primary"
                        onClick={() => void handleApprove()}
                        disabled={deciding || !isActionable}
                      >
                        <PortalIcon name="check" size={15} />
                        <span>{deciding ? "Approving..." : "Approve device"}</span>
                      </Button>
                    </div>
                  </div>
                )}

                <p className="m-0 flex items-center gap-1.5 text-[12.5px] text-ink-muted">
                  <PortalIcon name="shield" size={13} className="shrink-0 text-good" />
                  <span>Only a revocable node credential is sent to your terminal.</span>
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
