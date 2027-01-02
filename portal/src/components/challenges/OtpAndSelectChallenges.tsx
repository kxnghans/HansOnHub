import { useEffect, useRef, useState } from "react";
import type { PortalLiveChallenge } from "../../types";
import { encryptChallengeSecret } from "../../utils/challenge-e2ee";
import { pastedOtp } from "../../utils/otp";
import { formatHost } from "../../utils/workspace";
import { ClientBadge } from "../ClientBadge";
import { PortalIcon, VaultIdentityIcon } from "../Icons";
import { NotificationAge } from "../NotificationAge";
import { SiteFavicon } from "../SiteFavicon";
import {
  formatExpiryClock,
  groupByVault,
  resolveSourceVaultId,
  type ChallengeCardCommonProps,
} from "./challenge-helpers";

export function TakeoverHandoffChallengeCard({
  challenge,
  adapter,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  nowMs,
  respond,
  onOpenTakeover,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "takeover_handoff" }>;
  onOpenTakeover?: (challenge: Extract<PortalLiveChallenge, { kind: "takeover_handoff" }>) => void;
}) {
  return (
    <section data-focus-id={focusId} className={cardCls("is-urgent-challenge")} aria-label="Sign-in takeover">
      <div className="needs-you-head">
        <div className="needs-you-title-row">
          <span className="needs-you-icon" aria-hidden="true"><PortalIcon name="lock" size={14} /></span>
          <strong>Sign-in takeover</strong>
          <span className="needs-you-sep" aria-hidden="true">·</span>
          <ClientBadge client={clientLabel} size="xs" />
        </div>
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
      </div>
      <div className="needs-you-meta-line">
        <SiteFavicon originOrHost={challenge.origin} mode={adapter.mode} size={13} className="site-favicon-inline" />
        <span className="mono">{formatHost(challenge.origin)}</span>
        <span className="needs-you-vdivider" aria-hidden="true" />
        <span>{challenge.profileName ?? challenge.profileId}</span>
      </div>
      <div className="needs-you-footer is-end">
        <button type="button" className="btn-secondary btn-sm" disabled={busy || !adapter.respondChallenge}
          onClick={() => void respond({ decision: "cancel" })}>Dismiss</button>
        <button type="button" className="btn-primary btn-sm" disabled={!adapter.takeover || !onOpenTakeover || !challenge.nodeId}
          onClick={() => onOpenTakeover?.(challenge)}>Take over</button>
      </div>
      {error && <p className="needs-you-error" role="alert">{error}</p>}
    </section>
  );
}

export function OtpChallengeCard({
  challenge,
  adapter,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  setError,
  otpCode,
  setOtpCode,
  respond,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "otp" }>;
  otpCode: string;
  setOtpCode: (next: string) => void;
}) {
  const otpInput = useRef<HTMLInputElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorNotice.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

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
            {challenge.returnHost && formatHost(challenge.returnHost) !== formatHost(challenge.domain)
              ? ` → ${formatHost(challenge.returnHost)}`
              : ""}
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
          className="btn-secondary btn-sm approval-btn-deny"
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

export function AccountSelectChallengeCard({
  challenge,
  adapter,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  nowMs,
  respond,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "account_select" }>;
}) {
  const [rememberAccount, setRememberAccount] = useState(false);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>(() =>
    challenge.accounts.length > 0 ? [challenge.accounts[0]!.id] : [],
  );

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
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
      </div>
      <div className="needs-you-meta-line">
        <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
        <span className="mono">{formatHost(challenge.origin || challenge.domain)}</span>
      </div>

      <div className="needs-you-vault-groups">
        {groups.map((group) => {
          const cardHost = formatHost(challenge.origin || challenge.domain);
          return (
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
                const extraOrigin = acct.origin && formatHost(acct.origin) !== cardHost ? formatHost(acct.origin) : "";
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
                      {(acct.username || extraOrigin) && (
                        <small className="mono">
                          {[acct.username, extraOrigin].filter(Boolean).join(" · ")}
                        </small>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        );
        })}
      </div>

      {canRemember && (
        <label className="needs-you-choice-row">
          <input type="checkbox" checked={rememberAccount} disabled={busy}
            onChange={(event) => setRememberAccount(event.currentTarget.checked)} />
          <span>Remember for this site</span>
        </label>
      )}
      <div className="needs-you-footer is-end">
        <button
          type="button"
          className="btn-secondary btn-sm approval-btn-deny"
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
          {multi && selectedAccounts.length > 1 ? `Sign in (${selectedAccounts.length})` : "Sign in"}
        </button>
      </div>
      {error && <p className="needs-you-error" role="alert">{error}</p>}
    </section>
  );
}

export function SecretInsertChallengeCard({
  challenge,
  adapter,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  nowMs,
  respond,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "secret_insert" }>;
}) {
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
      </div>
      <div className="needs-you-meta-line">
        <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
        <span className="mono">{formatHost(challenge.origin || challenge.domain)}</span>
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
          className="btn-secondary btn-sm approval-btn-deny"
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

export function SecretSelectChallengeCard({
  challenge,
  adapter,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  nowMs,
  respond,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "secret_select" }>;
}) {
  const [selectedSecret, setSelectedSecret] = useState<string>(() =>
    challenge.secrets.length > 0 ? challenge.secrets[0]!.id : "",
  );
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
      </div>
      <div className="needs-you-meta-line">
        <SiteFavicon originOrHost={challenge.origin || challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
        <span className="mono">{formatHost(challenge.origin || challenge.domain)}</span>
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
                    <span className="needs-you-choice-copy is-inline">
                      <strong className="mono">{item.label}</strong>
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
          className="btn-secondary btn-sm approval-btn-deny"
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
