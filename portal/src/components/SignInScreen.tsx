import type { FormEvent } from "react";
import type { CloudEnvKey, PortalAdapter, PortalAuthState } from "../types";
import { isProductionHostname } from "../utils/runtime-config";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

export interface SignInScreenProps {
  adapter: PortalAdapter;
  auth: PortalAuthState;
  emailInput: string;
  passwordInput: string;
  authError: string | null;
  signingIn: boolean;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onSwitchEnv?: (env: CloudEnvKey) => void;
}

export function SignInScreen({
  adapter,
  auth,
  emailInput,
  passwordInput,
  authError,
  signingIn,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onSwitchEnv,
}: SignInScreenProps) {
  const showEnvSwitcher =
    Boolean(onSwitchEnv) &&
    typeof window !== "undefined" &&
    !isProductionHostname(window.location.hostname);

  return (
    <section className="signin-stage">
      <div className="panel-card signin-card hoh-hero-grid">
        <div className="signin-brand-row">
          <h1 className="signin-title">Sign in to HansOnHub</h1>
          <p className="card-sub">Open your Control Portal.</p>
        </div>

        {authError && <div className="inline-alert is-danger">{authError}</div>}

        <div className="oauth-stack">
          {auth.googleEnabled && adapter.startOAuth && (
            <button
              type="button"
              className="btn-primary oauth-btn"
              onClick={() => adapter.startOAuth?.("google")}
            >
              <PortalIcon name="google" size={16} />
              <span>Continue with Google</span>
            </button>
          )}
          {auth.githubEnabled && adapter.startOAuth && (
            <button
              type="button"
              className="btn-secondary oauth-btn"
              onClick={() => adapter.startOAuth?.("github")}
            >
              <PortalIcon name="github" size={16} />
              <span>Continue with GitHub</span>
            </button>
          )}
        </div>

        <div className="divider-label">
          <span>Or use email</span>
        </div>

        <form className="form-stack" onSubmit={onSubmit}>
          <label className="field-group">
            <span className="field-label">Email</span>
            <input
              className="text-input"
              type="email"
              autoComplete="email"
              required
              placeholder="you@domain.com"
              value={emailInput}
              onChange={(e) => onEmailChange(e.target.value)}
            />
          </label>

          <label className="field-group">
            <span className="field-label">Password</span>
            <input
              className="text-input"
              type="password"
              autoComplete="current-password"
              required
              value={passwordInput}
              onChange={(e) => onPasswordChange(e.target.value)}
            />
          </label>

          <button type="submit" className="btn-secondary" disabled={signingIn}>
            <PortalIcon name="mail" size={15} />
            <span>{signingIn ? "Signing in..." : "Sign in"}</span>
          </button>
        </form>
        <p className="card-sub">Website sign-ins are separate and happen on your device.</p>

        {showEnvSwitcher && onSwitchEnv && (
          <div className="env-switch-row">
            <span className="field-label">Environment</span>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Select cloud environment"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              value={auth.env}
              onChange={onSwitchEnv}
              options={[
                { value: "prod", label: "Prod", tone: "accent" },
                { value: "qa", label: "QA", tone: "approve" },
              ]}
            />
          </div>
        )}
      </div>
    </section>
  );
}
