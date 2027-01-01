import { useMemo, useState } from "react";
import type {
  ChallengeResponsePayload,
  PortalAdapter,
  PortalLiveChallenge,
} from "../types";
import { CompleteFormCard } from "./CompleteFormCard";
import {
  AccountSelectChallengeCard,
  OtpChallengeCard,
  SecretInsertChallengeCard,
  SecretSelectChallengeCard,
  TakeoverHandoffChallengeCard,
} from "./challenges/OtpAndSelectChallenges";
import {
  PaymentFillChallengeCard,
  PhonePushChallengeCard,
  QrLinkChallengeCard,
  QrOpaqueChallengeCard,
  SystemActionChallengeCard,
} from "./challenges/QrPushPaymentChallenges";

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

  const common = {
    adapter,
    clientLabel,
    focusId,
    cardCls,
    busy,
    error,
    setError,
    nowMs,
    respond,
  };

  if (challenge.kind === "takeover_handoff") {
    return (
      <TakeoverHandoffChallengeCard
        {...common}
        challenge={challenge}
        onOpenTakeover={onOpenTakeover}
      />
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
    return (
      <OtpChallengeCard
        {...common}
        challenge={challenge}
        otpCode={otpCode}
        setOtpCode={setOtpCode}
      />
    );
  }

  /* 03: Multi-Account Selector grouped by vault */
  if (challenge.kind === "account_select") {
    return <AccountSelectChallengeCard {...common} challenge={challenge} />;
  }

  /* 04: Insert Secret (single API key / PAT) */
  if (challenge.kind === "secret_insert") {
    return <SecretInsertChallengeCard {...common} challenge={challenge} />;
  }

  /* 05: Choose Secret (vault-grouped radio list) */
  if (challenge.kind === "secret_select") {
    return <SecretSelectChallengeCard {...common} challenge={challenge} />;
  }

  /* 06 / 07: QR Link Vetted & Unvetted */
  if (challenge.kind === "qr_link") {
    return <QrLinkChallengeCard {...common} challenge={challenge} />;
  }

  /* 08: QR Opaque (WhatsApp) */
  if (challenge.kind === "qr_opaque") {
    return <QrOpaqueChallengeCard {...common} challenge={challenge} />;
  }

  /* 09: Phone Push Approval */
  if (challenge.kind === "phone_push") {
    return <PhonePushChallengeCard {...common} challenge={challenge} />;
  }

  /* 10: Blind Payment Card Fill Approval (ALWAYS requires explicit operator approval) */
  if (challenge.kind === "payment_fill") {
    return <PaymentFillChallengeCard {...common} challenge={challenge} />;
  }

  /* 11: Auto-Launch / System Management Browser Approval (Ask) */
  return <SystemActionChallengeCard {...common} challenge={challenge} />;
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
