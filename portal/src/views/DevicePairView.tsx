import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@hansonhub/ui/components/Badge";
import { Button } from "@hansonhub/ui/components/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@hansonhub/ui/components/Card";
import { Input } from "@hansonhub/ui/components/Input";
import { PortalIcon } from "@hansonhub/ui/icons";
import type { DevicePairingDetails, PortalAdapter } from "../types";
import {
  clearPendingDevicePairCode,
  isValidDeviceUserCode,
  loadPendingDevicePairCode,
  normalizeDeviceUserCode,
  savePendingAuthReturn,
  savePendingDevicePairCode,
} from "../utils/auth-handoff";

export interface DevicePairViewProps {
  adapter: PortalAdapter;
  initialCode?: string;
  requiresSignIn: boolean;
  onRequireSignIn?: () => void;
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
  initialCode,
  requiresSignIn,
  onRequireSignIn,
  onDone,
}: DevicePairViewProps) {
  const [codeInput, setCodeInput] = useState<string>(() => {
    const fromProp = initialCode ? normalizeDeviceUserCode(initialCode) : "";
    if (isValidDeviceUserCode(fromProp)) return fromProp;
    return loadPendingDevicePairCode() ?? "";
  });
  const [details, setDetails] = useState<DevicePairingDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [decision, setDecision] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Persist pending ?code=... across signed-out PKCE sign-in handoff.
  useEffect(() => {
    const normalized = normalizeDeviceUserCode(initialCode ?? codeInput);
    if (isValidDeviceUserCode(normalized)) {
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
  }, [initialCode, codeInput, requiresSignIn, onRequireSignIn]);

  // Live 1s expiry countdown while displaying verification card.
  useEffect(() => {
    if (!details || decision) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [details, decision]);

  const performLookup = useCallback(
    async (rawCode: string) => {
      const normalized = normalizeDeviceUserCode(rawCode);
      if (!isValidDeviceUserCode(normalized)) {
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
    if (requiresSignIn) return;
    const candidate = normalizeDeviceUserCode(initialCode ?? loadPendingDevicePairCode() ?? "");
    if (isValidDeviceUserCode(candidate) && !details && !decision && !loading && !error) {
      void performLookup(candidate);
    }
  }, [requiresSignIn, initialCode, details, decision, loading, error, performLookup]);

  const handleLookupSubmit = (event: FormEvent) => {
    event.preventDefault();
    void performLookup(codeInput);
  };

  const handleApprove = async () => {
    if (!details || !adapter.approveDevicePair) return;
    setDeciding(true);
    setError(null);
    try {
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

  return (
    <section
      className="mx-auto flex w-full max-w-lg flex-col gap-4 py-8"
      aria-label="Pair a device"
    >
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PortalIcon name="laptop" size={18} className="text-accent" />
              <CardTitle>Pair a device</CardTitle>
            </div>
            <Badge tone="neutral">RFC 8628</Badge>
          </div>
          <CardDescription>
            Verify the code and host details from your terminal before approving access.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {decision === "approved" && details ? (
            <div className="flex flex-col gap-3 rounded-lg border border-good/40 bg-good-wash p-4 text-sm text-ink">
              <div className="flex items-center gap-2 font-semibold text-good">
                <PortalIcon name="check" size={16} />
                <span>Device approved</span>
              </div>
              <p className="text-ink-muted">
                <strong>{details.node_name}</strong> ({details.node_id}) is now authorized.
                Return to your terminal to finish setup.
              </p>
              {onDone && (
                <div>
                  <Button variant="primary" size="sm" onClick={onDone}>
                    Go to workspace
                  </Button>
                </div>
              )}
            </div>
          ) : decision === "denied" && details ? (
            <div className="flex flex-col gap-3 rounded-lg border border-danger/40 bg-danger-wash p-4 text-sm text-ink">
              <div className="flex items-center gap-2 font-semibold text-danger">
                <PortalIcon name="close" size={16} />
                <span>Pairing request denied</span>
              </div>
              <p className="text-ink-muted">
                Access was denied for <strong>{details.node_name}</strong> ({details.node_id}).
              </p>
              {onDone && (
                <div>
                  <Button variant="secondary" size="sm" onClick={onDone}>
                    Back to workspace
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <>
              <form className="flex items-end gap-2" onSubmit={handleLookupSubmit}>
                <label className="flex flex-1 flex-col gap-1.5 text-xs font-medium text-ink-muted">
                  <span>Pairing code</span>
                  <Input
                    value={codeInput}
                    onChange={(e) => setCodeInput(normalizeDeviceUserCode(e.target.value))}
                    placeholder="XXXX-XXXX"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono tracking-[0.12em]"
                    disabled={loading || deciding}
                  />
                </label>
                <Button type="submit" variant="secondary" disabled={loading || deciding}>
                  {loading ? "Checking..." : "Verify"}
                </Button>
              </form>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-danger/40 bg-danger-wash px-3 py-2 text-xs text-danger"
                >
                  {error}
                </div>
              )}

              {details && (
                <div className="flex flex-col gap-3 rounded-lg border border-line-strong bg-well p-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">Verify host identity</span>
                    <Badge tone={isExpired ? "danger" : isActionable ? "warm" : "neutral"}>
                      {isExpired
                        ? "Expired"
                        : isActionable
                          ? `Expires in ${formatExpiryCountdown(details.expires_at, nowMs)}`
                          : details.status}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
                    <dt className="text-ink-muted">Code</dt>
                    <dd className="font-mono font-semibold text-ink">{details.user_code}</dd>
                    <dt className="text-ink-muted">Device</dt>
                    <dd className="text-ink">{details.node_name}</dd>
                    <dt className="text-ink-muted">Node ID</dt>
                    <dd className="font-mono text-ink">{details.node_id}</dd>
                    <dt className="text-ink-muted">OS / Platform</dt>
                    <dd className="text-ink">{details.platform}</dd>
                    <dt className="text-ink-muted">CLI Version</dt>
                    <dd className="font-mono text-ink">{details.daemon_version}</dd>
                    <dt className="text-ink-muted">IP Address</dt>
                    <dd className="font-mono text-ink">{details.client_ip ?? "Unavailable"}</dd>
                    <dt className="text-ink-muted">Location</dt>
                    <dd className="text-ink">{details.client_geo ?? "Unavailable"}</dd>
                  </dl>

                  <p className="text-xs text-ink-muted">
                    Only approve if this matches the computer and location where you ran{" "}
                    <code>hansonhub login</code>.
                  </p>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void handleDeny()}
                      disabled={deciding || !isActionable}
                    >
                      Deny
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleApprove()}
                      disabled={deciding || !isActionable}
                    >
                      {deciding ? "Approving..." : "Approve device"}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
