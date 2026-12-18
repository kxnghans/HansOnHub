import type { PortalStatusSummary } from "../types";
export function PlanLockup({ status, onUpgrade }: { status: PortalStatusSummary; onUpgrade?: () => void }) {
  const tier = status.planTier;
  const label =
    status.mode === "local"
      ? "Local Guest"
      : tier === "relay" || tier === "pro"
        ? "HansOn Relay"
        : tier === "cloud"
          ? "HansOn Cloud"
          : tier === "team" || tier === "teams"
            ? "HansOn Teams"
            : tier === "developer"
              ? "Developer"
              : "Free Starter";
  return (
    <span className="plan-lock">
      <span className="chip-four" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      <strong>{label}</strong>
      {onUpgrade && (label === "Free Starter" || status.mode === "local") && (
        <>
          {" "}
          ·{" "}
          <button className="link-action" onClick={onUpgrade}>
            Upgrade ›
          </button>
        </>
      )}
    </span>
  );
}
