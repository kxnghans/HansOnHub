import { pastedOtp } from "../utils/otp";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChallengeResponsePayload,
  PortalAdapter,
  PortalLiveChallenge,
  PortalVaultItemChoice,
} from "../types";
import { ClientBadge } from "./ClientBadge";
import { CompleteFormCard } from "./CompleteFormCard";
import { NotificationAge } from "./NotificationAge";
import { PortalIcon, VaultIdentityIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";
import { PortalModal } from "./Modals";
import { encryptChallengeSecret } from "../utils/challenge-e2ee";
import { formatHost } from "../utils/workspace";

interface LiveChallengeBannerProps {
  challenges: PortalLiveChallenge[];
  adapter: PortalAdapter;
  formatClientName: (clientId: string) => string;
  highlightId?: string | null;
  nowMs?: number;
  onRefresh: () => void;
  onChallengeResolved?: (id: string) => void;
  onOpenTakeover?: (challenge: Extract<PortalLiveChallenge, { kind: "takeover_handoff" }>) => void;
  onNotify?: (message: string, tone?: "good" | "info" | "danger") => void;
}

interface VaultGroup {
  vaultId: string;
  vaultName: string;
  items: PortalVaultItemChoice[];
}

function groupByVault(items: PortalVaultItemChoice[]): VaultGroup[] {
  const map = new Map<string, VaultGroup>();
  for (const item of items) {
    const key = item.vaultId || item.vaultName;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      map.set(key, {
        vaultId: key,
        vaultName: item.vaultName || "Local Vault",
        items: [item],
      });
    }
  }
  return Array.from(map.values());
}

function extractUrlHost(rawUrl: string, fallbackHost?: string): string {
  if (fallbackHost) return fallbackHost;
  try {
    return new URL(rawUrl).host || rawUrl;
  } catch {
    return formatHost(rawUrl);
  }
}

function resolveSourceVaultId(source?: string | null): string | null {
  const normalized = (source ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("bitwarden")) return "bitwarden";
  if (normalized.includes("1password")) return "1password";
  if (normalized.includes("infisical")) return "infisical";
  if (normalized.includes("keepass")) return "keepassxc";
  return null;
}

function formatExpiryClock(expiresAt?: string | null): string | null {
  if (!expiresAt) return null;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function VerificationDetails({ challenge }: {
  challenge: Extract<PortalLiveChallenge, { kind: "otp" | "phone_push" }>;
}) {
  const parts: string[] = [];
  if (challenge.source) parts.push(challenge.source);
  if (challenge.account) parts.push(challenge.account);
  const expiry = formatExpiryClock(challenge.expiresAt);
  if (expiry) parts.push(`Expires ${expiry}`);
  if (!challenge.returnHost && parts.length === 0) return null;
  return (
    <div className="needs-you-detail">
      {challenge.returnHost && <div>{challenge.domain} → {challenge.returnHost}</div>}
      {parts.length > 0 && <span>{parts.join(" · ")}</span>}
    </div>
  );
}

function ChallengeCard({
  challenge,
  adapter,
  clientLabel,
  highlighted,
  nowMs,
  onRefresh,
  onResolved,
  onOpenTakeover,
  onNotify,
}: {
  challenge: PortalLiveChallenge;
  adapter: PortalAdapter;
  clientLabel: string;
  highlighted?: boolean;
  nowMs?: number;
  onRefresh: () => void;
  onResolved: (id: string) => void;
  onOpenTakeover?: LiveChallengeBannerProps["onOpenTakeover"];
  onNotify?: (message: string, tone?: "good" | "info" | "danger") => void;
}) {
  const focusId = `challenge:${challenge.id}`;
  const cardCls = (extra?: string) =>
    ["panel-card needs-you-strip", extra ?? "", highlighted ? "is-search-highlight" : ""]
      .filter(Boolean)
      .join(" ");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const otpInput = useRef<HTMLInputElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorNotice.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  const [rememberAccount, setRememberAccount] = useState(false);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>(() =>
    challenge.kind === "account_select" && challenge.accounts.length > 0 ? [challenge.accounts[0]!.id] : []
  );
  const [selectedSecret, setSelectedSecret] = useState<string>(() =>
    challenge.kind === "secret_select" && challenge.secrets.length > 0 ? challenge.secrets[0]!.id : ""
  );
  const [urlExpanded, setUrlExpanded] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const respond = async (payload: ChallengeResponsePayload) => {
    if (!adapter.respondChallenge || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await adapter.respondChallenge(challenge.id, payload, challenge.nodeId);
      onResolved(challenge.id);
      if (result === "stale") {
        onNotify?.("That request already expired or was handled.", "info");
        onRefresh();
        return;
      }
      const toastMsg =
        payload.decision === "approve"
          ? challenge.kind === "payment_fill"
            ? "Card fill approved — review before paying"
            : "Approved — agent can continue"
          : payload.decision === "submit"
            ? "Verification code submitted"
            : payload.decision === "deny"
              ? "Request denied"
              : "Request canceled";
      onNotify?.(toastMsg, payload.decision === "approve" || payload.decision === "submit" ? "good" : "info");
      onRefresh();
    } catch (err) {
      if (challenge.kind === "otp" && payload.decision === "submit") {
        setOtpCode("");
        setError("Verification wasn’t confirmed. Check the site before trying a fresh code.");
        onNotify?.("Verification wasn’t confirmed. Check the site before retrying.", "info");
        onRefresh();
        return;
      }
      setError(err instanceof Error && err.message ? err.message : "Could not send response. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (challenge.kind === "takeover_handoff") {
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Sign-in takeover">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true"><PortalIcon name="lock" size={14} /></span>
            <strong>Sign-in takeover</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-warn">Sign in</span>
        </div>
        <div className="needs-you-meta-line">
          <SiteFavicon originOrHost={challenge.origin} mode={adapter.mode} size={13} className="site-favicon-inline" />
          <span>{formatHost(challenge.origin)}</span>
          <span className="needs-you-vdivider" aria-hidden="true" />
          <span>{challenge.profileName ?? challenge.profileId}</span>
        </div>
        <div className="needs-you-actions">
          <button type="button" className="btn-secondary btn-sm" disabled={busy || !adapter.respondChallenge}
            onClick={() => void respond({ decision: "cancel" })}>Dismiss</button>
          <button type="button" className="btn-primary btn-sm" disabled={!adapter.takeover || !onOpenTakeover || !challenge.nodeId}
            onClick={() => onOpenTakeover?.(challenge)}>Take over</button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 01b: Tier 2 Complete Form (multi-field E2EE JWE submission) */
  if (challenge.kind === "complete_form") {
    return (
      <CompleteFormCard
        challenge={challenge}
        adapter={adapter}
        clientLabel={clientLabel}
        highlighted={highlighted}
        nowMs={nowMs}
        onRefresh={onRefresh}
        onResolved={onResolved}
        onNotify={onNotify}
      />
    );
  }

  /* 02: Sign-in Code (OTP) */
  if (challenge.kind === "otp") {
    const digits = challenge.digits ?? 6;
    const maxLen = Math.max(digits, 12);
    const paste = (text: string) => {
      const code = pastedOtp(text, digits);
      setOtpCode(code ?? "");
      setError(code ? "" : "Copy just the sign-in code or enter it manually.");
      otpInput.current?.focus();
    };
    const cleanCode = otpCode.replace(/\s+/g, "");
    const vaultId = resolveSourceVaultId(challenge.source);
    const expiryClock = formatExpiryClock(challenge.expiresAt);
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Sign-in code challenge">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="lock" size={14} />
            </span>
            <strong>Sign-in code</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          {expiryClock ? (
            <span className="badge is-warn needs-you-expiry-badge" title={`Expires ${expiryClock}`}>
              <PortalIcon name="clock" size={11} />
              <span>{expiryClock}</span>
            </span>
          ) : (
            <span className="badge is-warn">OTP</span>
          )}
        </div>

        <div className="needs-you-chip-row">
          <span className="needs-you-chip">
            <SiteFavicon originOrHost={challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
            <span className="mono">
              {formatHost(challenge.domain)}
              {challenge.returnHost ? ` → ${formatHost(challenge.returnHost)}` : ""}
            </span>
          </span>
          {challenge.account ? (
            <span className="needs-you-chip" title={challenge.source ? `${challenge.source} · ${challenge.account}` : challenge.account}>
              {vaultId ? <VaultIdentityIcon vaultId={vaultId} size={13} decorative /> : <PortalIcon name="user" size={12} />}
              <span>{challenge.account}</span>
            </span>
          ) : vaultId ? (
            <span className="needs-you-chip" title={challenge.source ?? undefined}>
              <VaultIdentityIcon vaultId={vaultId} size={13} decorative />
              <span>{challenge.source}</span>
            </span>
          ) : challenge.source ? (
            <span className="needs-you-chip">
              <span>{challenge.source}</span>
            </span>
          ) : null}
          {challenge.hint && (
            <span className="needs-you-chip is-muted">
              <span>{challenge.hint}</span>
            </span>
          )}
        </div>

        <form
          className="needs-you-otp-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (cleanCode.length >= 4) {
              void (async () => {
                const encryptedCode = await encryptChallengeSecret(challenge.e2eePublicKey, cleanCode);
                if (adapter.mode === "cloud") {
                  if (!encryptedCode) {
                    setError("End-to-end encryption unavailable for this device. Refresh or use Take Over.");
                    return;
                  }
                  await respond({ decision: "submit", encryptedCode });
                  return;
                }
                await respond(
                  encryptedCode
                    ? { decision: "submit", encryptedCode }
                    : { decision: "submit", code: cleanCode },
                );
              })();
            }
          }}
        >
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            ref={otpInput}
            onPaste={event => {
              event.preventDefault();
              paste(event.clipboardData.getData("text/plain"));
            }}
            className="text-input needs-you-otp-input mono"
            placeholder={"0".repeat(digits)}
            aria-label={`${digits}-digit sign-in code`}
            value={otpCode}
            disabled={busy}
            onChange={event => {
              setError("");
              setOtpCode(event.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, maxLen));
            }}
          />
          <button type="button" className="btn-secondary btn-sm" disabled={busy}
            onClick={async () => {
              const input = otpInput.current;
              try {
                const text = await navigator.clipboard.readText();
                if (input && input === otpInput.current && !input.disabled) paste(text);
              } catch {
                setError("Clipboard access unavailable. Paste into the code field or type the code.");
                otpInput.current?.focus();
              }
            }}>Paste</button>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="submit"
            className="btn-primary btn-sm"
            disabled={busy || cleanCode.length < 4}
          >
            Submit
          </button>
        </form>
        {error && <p ref={errorNotice} className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 03: Multi-Account Selector grouped by vault */
  if (challenge.kind === "account_select") {
    const groups = groupByVault(challenge.accounts);
    const multi = Boolean(challenge.multiSelect);
    const canRemember = adapter.mode === "local" && selectedAccounts.length === 1 &&
      Boolean(challenge.rememberOrigin) && challenge.accounts.some((account) =>
        account.id === selectedAccounts[0] && Boolean(account.username) && account.origin === challenge.rememberOrigin);
    const toggleAccount = (id: string) => {
      setRememberAccount(false);
      if (!multi) {
        setSelectedAccounts([id]);
        return;
      }
      setSelectedAccounts((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    };

    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Choose account challenge">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="lock" size={14} />
            </span>
            <strong>{multi ? "Choose accounts" : "Choose account"}</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
        <div className="needs-you-meta-line">
          <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
          <span className="mono">{challenge.origin || formatHost(challenge.domain)}</span>
        </div>

        <div className="needs-you-vault-groups">
          {groups.map((group) => (
            <div key={group.vaultId} className="needs-you-vault-group">
              <div className="needs-you-divider" aria-hidden="true" />
              <div className="needs-you-vault-header">
                <PortalIcon name="vault" size={13} />
                <span>
                  {group.vaultName} · {group.items.length} {group.items.length === 1 ? "login" : "logins"}
                </span>
              </div>
              <div className="needs-you-choice-list" role={multi ? "group" : "radiogroup"}>
                {group.items.map((acct) => {
                  const checked = selectedAccounts.includes(acct.id);
                  return (
                    <label
                      key={acct.id}
                      className={checked ? "needs-you-choice-row is-selected" : "needs-you-choice-row"}
                    >
                      <input
                        type={multi ? "checkbox" : "radio"}
                        name={`acct-${challenge.id}`}
                        checked={checked}
                        disabled={busy}
                        onChange={() => toggleAccount(acct.id)}
                      />
                      <span className="needs-you-choice-copy">
                        <strong>{acct.label}</strong>
                        {(acct.username || acct.origin) && (
                          <small className="mono">
                            {[acct.username, acct.origin].filter(Boolean).join(" · ")}
                          </small>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {canRemember && (
          <label className="needs-you-choice-row">
            <input type="checkbox" checked={rememberAccount} disabled={busy}
              onChange={(event) => setRememberAccount(event.currentTarget.checked)} />
            <span>Remember this account for this client and site after sign-in is verified</span>
          </label>
        )}
        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy || selectedAccounts.length === 0}
            onClick={() =>
              void respond(
                multi
                  ? { decision: "approve", selectedIds: selectedAccounts, ...(canRemember && rememberAccount ? { rememberAccount: true } : {}) }
                  : { decision: "approve", selectedId: selectedAccounts[0], ...(canRemember && rememberAccount ? { rememberAccount: true } : {}) },
              )
            }
          >
            {selectedAccounts.length > 0 ? `Sign in (${selectedAccounts.length})` : "Sign in"}
          </button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 04: Insert Secret (single API key / PAT) */
  if (challenge.kind === "secret_insert") {
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Insert secret challenge">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="key" size={14} />
            </span>
            <strong>Insert secret</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-warn">Ask</span>
        </div>
        <div className="needs-you-meta-line">
          <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
          <span className="mono">{challenge.origin || formatHost(challenge.domain)}</span>
          {challenge.vaultName && (
            <>
              <span className="needs-you-vdivider" aria-hidden="true" />
              <span>{challenge.vaultName}</span>
            </>
          )}
        </div>

        <div className="needs-you-inner-box needs-you-secret-row">
          <div className="needs-you-choice-copy">
            <strong className="mono">{challenge.secretLabel}</strong>
          </div>
          <code className="needs-you-secret-mask mono" aria-label="Masked secret value">
            {challenge.maskedPreview || "••••••••"}
          </code>
        </div>

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "approve", selectedId: challenge.secretId })}
          >
            Insert
          </button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 05: Choose Secret (vault-grouped radio list) */
  if (challenge.kind === "secret_select") {
    const groups = groupByVault(challenge.secrets);
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Choose secret challenge">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="key" size={14} />
            </span>
            <strong>Choose secret</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
        <div className="needs-you-meta-line">
          <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
          <span className="mono">{challenge.origin || formatHost(challenge.domain)}</span>
        </div>

        <div className="needs-you-vault-groups">
          {groups.map((group) => (
            <div key={group.vaultId} className="needs-you-vault-group">
              <div className="needs-you-divider" aria-hidden="true" />
              <div className="needs-you-vault-header">
                <PortalIcon name="vault" size={13} />
                <span>
                  {group.vaultName} · {group.items.length} {group.items.length === 1 ? "secret" : "secrets"}
                </span>
              </div>
              <div className="needs-you-choice-list" role="radiogroup">
                {group.items.map((item) => {
                  const checked = selectedSecret === item.id;
                  return (
                    <label
                      key={item.id}
                      className={checked ? "needs-you-choice-row is-selected" : "needs-you-choice-row"}
                    >
                      <input
                        type="radio"
                        name={`secret-${challenge.id}`}
                        checked={checked}
                        disabled={busy}
                        onChange={() => setSelectedSecret(item.id)}
                      />
                      <span className="needs-you-choice-copy">
                        <strong>{item.label}</strong>
                        <code className="needs-you-secret-mask mono">{item.maskedPreview || "••••••••"}</code>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy || !selectedSecret}
            onClick={() => void respond({ decision: "approve", selectedId: selectedSecret })}
          >
            Insert secret
          </button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 06 / 07: QR Link Vetted & Unvetted */
  if (challenge.kind === "qr_link") {
    const displayHost = extractUrlHost(challenge.url, challenge.host);
    return (
      <section
        data-focus-id={focusId}
        className={cardCls(challenge.vetted ? "is-urgent-challenge" : "is-warn-edge is-urgent-challenge")}
        aria-label="QR link sign-in challenge"
      >
        <div className="needs-you-head is-single-line">
          <div className="needs-you-title-row">
            <span className={challenge.vetted ? "needs-you-icon" : "needs-you-icon is-warn"} aria-hidden="true">
              <PortalIcon name="qr" size={14} />
            </span>
            <strong>QR sign-in</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className={challenge.vetted ? "badge is-good" : "badge is-warn"}>
            {challenge.vetted ? "Vetted" : "Unvetted"}
          </span>
        </div>

        <div className="needs-you-inner-box needs-you-qr-box">
          <div className="needs-you-qr-link-row">
            <a
              href={challenge.url}
              target="_blank"
              rel="noopener noreferrer"
              className={challenge.vetted ? "needs-you-action-link" : "needs-you-action-link is-unvetted"}
            >
              <span>{challenge.actionLabel || `Open ${displayHost}`}</span>
              <PortalIcon name="externalLink" size={12} />
            </a>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setQrModalOpen(true)}
            >
              View QR
            </button>
          </div>

          <div className="needs-you-url-row">
            <SiteFavicon originOrHost={displayHost} mode={adapter.mode} size={13} className="site-favicon-inline" />
            <span className={urlExpanded ? "needs-you-url-text is-expanded mono" : "needs-you-url-text mono"}>
              {challenge.url}
            </span>
            <button
              type="button"
              className="needs-you-url-toggle"
              aria-expanded={urlExpanded}
              aria-label={urlExpanded ? "Collapse full URL" : "Expand full URL"}
              onClick={() => setUrlExpanded((prev) => !prev)}
            >
              <PortalIcon name={urlExpanded ? "chevronUp" : "chevronDown"} size={14} />
            </button>
          </div>
        </div>

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "cancel" })}
          >
            Cancel
          </button>
        </div>

        <PortalModal open={qrModalOpen} icon="qr" title="QR sign-in" onClose={() => setQrModalOpen(false)}>
          <div className="modal-body needs-you-qr-modal">
            {challenge.qrDataUrl ? (
              <img src={challenge.qrDataUrl} alt={`QR code for ${displayHost}`} className="needs-you-qr-img" />
            ) : (
              <div className="needs-you-qr-placeholder">
                <PortalIcon name="qr" size={44} />
                <span className="mono">{displayHost}</span>
              </div>
            )}
            <code className="needs-you-qr-modal-url mono">{challenge.url}</code>
          </div>
        </PortalModal>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 08: QR Opaque (WhatsApp) */
  if (challenge.kind === "qr_opaque") {
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Opaque QR sign-in challenge">
        <div className="needs-you-head is-single-line">
          <div className="needs-you-title-row">
            <span className="needs-you-icon is-accent" aria-hidden="true">
              <PortalIcon name="qr" size={14} />
            </span>
            <strong>QR sign-in</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-muted">App scan</span>
        </div>

        <div className="needs-you-inner-box needs-you-qr-opaque-box">
          <div className="needs-you-qr-opaque-copy">
            <strong>{challenge.title || "Scan with mobile app"}</strong>
            <div className="needs-you-url-row">
              <SiteFavicon originOrHost={challenge.host} mode={adapter.mode} size={13} className="site-favicon-inline" />
              <span className="mono">{formatHost(challenge.host)}</span>
            </div>
            <small className="needs-you-subnote">
              {challenge.qrDataUrl ? "Camera scan required · No web link" : "QR image unavailable — use Take over"}
            </small>
          </div>
          <div className="needs-you-qr-opaque-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={busy}
              onClick={() => void respond({ decision: "cancel" })}
            >
              Cancel
            </button>
            {challenge.qrDataUrl && (
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => setQrModalOpen(true)}
              >
                View QR
              </button>
            )}
          </div>
        </div>

        {challenge.qrDataUrl && (
          <PortalModal open={qrModalOpen} icon="qr" title={challenge.title || "QR sign-in"} onClose={() => setQrModalOpen(false)}>
            <div className="modal-body needs-you-qr-modal">
              <img src={challenge.qrDataUrl} alt={`QR code for ${challenge.host}`} className="needs-you-qr-img" />
              <small className="needs-you-subnote">Camera scan required · No web link</small>
            </div>
          </PortalModal>
        )}
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 09: Phone Push Approval */
  if (challenge.kind === "phone_push") {
    const promptLine =
      challenge.action || challenge.promptText ||
      (challenge.challengeNumber && challenge.appName
        ? `Tap ${challenge.challengeNumber} in your ${challenge.appName}`
        : "Approve sign-in on your phone");
    return (
      <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Phone push approval">
        <div className="needs-you-head is-single-line">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="smartphone" size={14} />
            </span>
            <strong>Phone approval</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-good">Waiting…</span>
        </div>

        {challenge.domain && (
          <div className="needs-you-meta-line">
            <SiteFavicon originOrHost={challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
            <span className="mono">{formatHost(challenge.domain)}</span>
          </div>
        )}

        <VerificationDetails challenge={challenge} />
        <div className="needs-you-inner-box needs-you-push-box">
          {challenge.challengeNumber && (
            <span className="needs-you-push-num mono">{challenge.challengeNumber}</span>
          )}
          <strong>{promptLine}</strong>
        </div>

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "cancel" })}
          >
            Cancel
          </button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 10: Blind Payment Card Fill Approval (ALWAYS requires explicit operator approval) */
  if (challenge.kind === "payment_fill") {
    const maskedCard = challenge.last4
      ? `${challenge.brand || "Card"} •••• ${challenge.last4}`
      : challenge.label || "Payment method";
    const expiry =
      challenge.expMonth && challenge.expYear
        ? `${challenge.expMonth}/${challenge.expYear.slice(-2)}`
        : "";
    return (
      <section data-focus-id={focusId} className={cardCls("is-warn-edge is-urgent-challenge")} aria-label="Fill payment card approval">
        <div className="needs-you-head">
          <div className="needs-you-title-row">
            <span className="needs-you-icon" aria-hidden="true">
              <PortalIcon name="creditCard" size={14} />
            </span>
            <strong>Fill payment card</strong>
            <span className="needs-you-sep" aria-hidden="true">·</span>
            <ClientBadge client={clientLabel} size="xs" />
          </div>
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-warn">Ask</span>
        </div>

        <div className="needs-you-meta-line">
          <SiteFavicon
            originOrHost={challenge.origin || challenge.domain}
            mode={adapter.mode}
            size={13}
            className="site-favicon-inline"
          />
          <span className="mono">{formatHost(challenge.origin || challenge.domain)}</span>
          {challenge.merchantHint && (
            <>
              <span className="needs-you-vdivider" aria-hidden="true" />
              <span>{challenge.merchantHint}</span>
            </>
          )}
        </div>

        <div className="needs-you-inner-box needs-you-secret-row">
          <div className="needs-you-choice-copy">
            <strong>{maskedCard}</strong>
            {expiry && <small className="mono">Exp {expiry}</small>}
          </div>
          {challenge.amountHint ? (
            <code className="needs-you-secret-mask mono" aria-label="Amount hint">
              {challenge.amountHint}
            </code>
          ) : (
            <span className="badge is-muted">{challenge.provider}</span>
          )}
        </div>

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy}
            onClick={() =>
              void respond({ decision: "approve", selectedId: challenge.paymentHandle })
            }
          >
            Fill card
          </button>
        </div>
        {error && <p className="needs-you-error" role="alert">{error}</p>}
      </section>
    );
  }

  /* 11: Auto-Launch / System Management Browser Approval (Ask) */
  const systemActionTitle =
    challenge.operation?.startsWith("system:acknowledge:") ? "Clear interrupted action" :
    challenge.operation?.startsWith("system:diagnostics:") ? "Read device diagnostics" :
    challenge.operation === "system:recover" ? "Recover browser" :
    challenge.operation === "system:stop"
      ? "Stop browser"
      : challenge.operation === "system:headed"
        ? "Restart browser (visible)"
        : challenge.operation === "system:headless"
          ? "Restart browser (background)"
          : challenge.operation === "system:restart"
            ? "Restart browser"
            : challenge.promptText && /stop/i.test(challenge.promptText)
              ? "Stop browser"
              : challenge.promptText && /restart/i.test(challenge.promptText)
                ? "Restart browser"
                : "Launch browser";
  return (
    <section data-focus-id={focusId} className={cardCls()} aria-label={`${systemActionTitle} approval`}>
      <div className="needs-you-head">
        <div className="needs-you-title-row">
          <span className="needs-you-icon" aria-hidden="true">
            <PortalIcon name="monitor" size={14} />
          </span>
          <strong>{systemActionTitle}</strong>
          <span className="needs-you-sep" aria-hidden="true">·</span>
          <ClientBadge client={clientLabel} size="xs" />
        </div>
        <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        <span className="badge is-warn">Ask</span>
      </div>

      {(challenge.nodeName || challenge.browserName) && (
        <div className="needs-you-meta-line">
          {challenge.nodeName && <span className="mono">{challenge.nodeName}</span>}
          {challenge.nodeName && challenge.browserName && (
            <span className="needs-you-vdivider" aria-hidden="true" />
          )}
          {challenge.browserName && <span>{challenge.browserName}</span>}
        </div>
      )}
      {challenge.promptText && (
        <p className="needs-you-detail">{challenge.promptText}</p>
      )}

      <div className="needs-you-footer">
        <span className="needs-you-profile-label mono">{challenge.profileName}</span>
        <div className="needs-you-actions">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "deny" })}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy}
            onClick={() => void respond({ decision: "approve" })}
          >
            Approve
          </button>
        </div>
      </div>
      {error && <p className="needs-you-error" role="alert">{error}</p>}
    </section>
  );
}

export function LiveChallengeBanner({
  challenges,
  adapter,
  formatClientName,
  highlightId,
  nowMs = Date.now(),
  onRefresh,
  onChallengeResolved,
  onOpenTakeover,
  onNotify,
}: LiveChallengeBannerProps) {
  const [resolvedIds, setResolvedIds] = useState<Record<string, true>>({});
  const markResolved = (id: string) => {
    setResolvedIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
    onChallengeResolved?.(id);
  };
  const active = useMemo(
    () =>
      challenges.filter(
        (c) =>
          !resolvedIds[c.id] &&
          (!c.status || c.status === "pending") &&
          (!c.expiresAt || Date.parse(c.expiresAt) > nowMs)
      ),
    [challenges, resolvedIds, nowMs]
  );

  if (active.length === 0) return null;

  return (
    <div className="needs-you-stack" role="region" aria-label="Live challenges requiring attention">
      {active.map((challenge) => (
        <ChallengeCard
          key={challenge.id}
          challenge={challenge}
          adapter={adapter}
          nowMs={nowMs}
          clientLabel={challenge.clientName ?? (challenge.clientId ? formatClientName(challenge.clientId) : "MCP Client")}
          highlighted={highlightId === `challenge:${challenge.id}`}
          onRefresh={onRefresh}
          onResolved={markResolved}
          onOpenTakeover={onOpenTakeover}
          onNotify={onNotify}
        />
      ))}
    </div>
  );
}
