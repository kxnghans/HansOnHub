import { useState } from "react";
import type { PortalLiveChallenge } from "../../types";
import { formatHost } from "../../utils/workspace";
import { ClientBadge } from "../ClientBadge";
import { BrowserIdentityIcon, PortalIcon } from "../Icons";
import { PortalModal } from "../Modals";
import { NotificationAge } from "../NotificationAge";
import { SiteFavicon } from "../SiteFavicon";
import {
  extractUrlHost,
  formatExpiryClock,
  type ChallengeCardCommonProps,
} from "./challenge-helpers";

export function QrLinkChallengeCard({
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
  challenge: Extract<PortalLiveChallenge, { kind: "qr_link" }>;
}) {
  const [urlExpanded, setUrlExpanded] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className={challenge.vetted ? "badge is-good" : "badge is-warn"}>
            {challenge.vetted ? "Vetted" : "Unvetted"}
          </span>
        </div>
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

export function QrOpaqueChallengeCard({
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
  challenge: Extract<PortalLiveChallenge, { kind: "qr_opaque" }>;
}) {
  const [qrModalOpen, setQrModalOpen] = useState(false);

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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-muted">App scan</span>
        </div>
      </div>

      <div className="needs-you-inner-box needs-you-qr-opaque-box">
        <div className="needs-you-qr-opaque-copy">
          <strong>{challenge.title || "Scan with mobile app"}</strong>
          <div className="needs-you-url-row">
            <SiteFavicon originOrHost={challenge.host} mode={adapter.mode} size={13} className="site-favicon-inline" />
            <span className="mono">{formatHost(challenge.host)}</span>
          </div>
          <small className="needs-you-subnote">
            {challenge.qrDataUrl ? "Camera scan only" : "QR image unavailable — use Take over"}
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

export function PhonePushChallengeCard({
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
  challenge: Extract<PortalLiveChallenge, { kind: "phone_push" }>;
}) {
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          {formatExpiryClock(challenge.expiresAt) ? (
            <span className="badge is-good needs-you-expiry-badge">
              <PortalIcon name="clock" size={11} />
              <span>{formatExpiryClock(challenge.expiresAt)}</span>
            </span>
          ) : (
            <span className="badge is-good">Waiting…</span>
          )}
        </div>
      </div>

      {(challenge.domain || challenge.account) && (
        <div className="needs-you-meta-line">
          {challenge.domain && (
            <>
              <SiteFavicon originOrHost={challenge.domain} mode={adapter.mode} size={13} className="site-favicon-inline" />
              <span className="mono">
                {formatHost(challenge.domain)}
                {challenge.returnHost && formatHost(challenge.returnHost) !== formatHost(challenge.domain)
                  ? ` → ${formatHost(challenge.returnHost)}`
                  : ""}
              </span>
            </>
          )}
          {challenge.domain && challenge.account && <span className="needs-you-vdivider" aria-hidden="true" />}
          {challenge.account && <span>{challenge.account}</span>}
        </div>
      )}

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

export function PaymentFillChallengeCard({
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
  challenge: Extract<PortalLiveChallenge, { kind: "payment_fill" }>;
}) {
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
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

export function SystemActionChallengeCard({
  challenge,
  clientLabel,
  focusId,
  cardCls,
  busy,
  error,
  nowMs,
  respond,
}: ChallengeCardCommonProps & {
  challenge: Extract<PortalLiveChallenge, { kind: "auto_launch" }>;
}) {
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
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
        </div>
      </div>

      <div className="needs-you-chip-row">
        {challenge.nodeName && (
          <span className="needs-you-chip">
            <PortalIcon name="laptop" size={12} />
            <span>{challenge.nodeName}</span>
          </span>
        )}
        {challenge.browserName && (
          <span className="needs-you-chip">
            <BrowserIdentityIcon browserKind={challenge.browserName} size={13} decorative />
            <span>{challenge.browserName}</span>
          </span>
        )}
        {challenge.profileName && (
          <span className="needs-you-chip is-muted">
            <PortalIcon name="layers" size={12} />
            <span>{challenge.profileName}</span>
          </span>
        )}
      </div>

      {challenge.promptText && (
        <div className="needs-you-inner-box">
          <p className="needs-you-prompt-note">{challenge.promptText}</p>
        </div>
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
          disabled={busy}
          onClick={() => void respond({ decision: "approve" })}
        >
          Approve
        </button>
      </div>
      {error && <p className="needs-you-error" role="alert">{error}</p>}
    </section>
  );
}
