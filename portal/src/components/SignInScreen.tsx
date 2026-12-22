import type { FormEvent } from "react";
import type { CloudEnvKey, PortalAdapter, PortalAuthState } from "../types";
import { isProductionHostname } from "../utils/runtime-config";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

export interface SignInFormProps {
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

export interface SignInCardContentProps extends SignInFormProps {
  title: string;
  subtitle: string;
  footnote?: string;
  primaryEmailSubmit?: boolean;
}

export type SignInScreenProps = SignInFormProps;

/**
 * Reusable Stitch sign-in card body shared between standalone SignInScreen
 * and the 2-column signed-out splits in OAuthConsentView and DevicePairView.
 */
export function SignInCardContent({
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
  title,
  subtitle,
  footnote = "Website sign-ins are separate and happen on your device.",
  primaryEmailSubmit = false,
}: SignInCardContentProps) {
  const showEnvSwitcher =
    Boolean(onSwitchEnv) &&
    typeof window !== "undefined" &&
    !isProductionHostname(window.location.hostname);

  const hasOAuth = (auth.googleEnabled || auth.githubEnabled) && Boolean(adapter.startOAuth);

  return (
    <>
      <div className="signin-brand-row">
        <h2 className="signin-title">{title}</h2>
        <p className="card-sub">{subtitle}</p>
      </div>

      {authError && (
        <div className="inline-alert is-danger" role="alert">
          <span>{authError}</span>
        </div>
      )}

      {hasOAuth && (
        <div className="oauth-stack">
          {auth.googleEnabled && adapter.startOAuth && (
            <button
              type="button"
              className={primaryEmailSubmit ? "btn-secondary oauth-btn" : "btn-primary oauth-btn"}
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
      )}

      {hasOAuth && (
        <div className="divider-label">
          <span>Or use email</span>
        </div>
      )}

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
            placeholder="At least 8 characters"
            value={passwordInput}
            onChange={(e) => onPasswordChange(e.target.value)}
          />
        </label>

        <button
          type="submit"
          className={primaryEmailSubmit ? "btn-primary oauth-btn" : "btn-secondary oauth-btn"}
          disabled={signingIn}
        >
          <PortalIcon name="mail" size={15} />
          <span>{signingIn ? "Signing in..." : "Sign in"}</span>
        </button>
      </form>

      {footnote && (
        <p className="card-sub flex items-start gap-1.5 text-[12.5px]">
          <PortalIcon name="shield" size={13} className="mt-[3px] shrink-0 text-ink-muted" />
          <span>{footnote}</span>
        </p>
      )}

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
    </>
  );
}

export function SignInScreen(props: SignInScreenProps) {
  return (
    <section className="signin-stage">
      <div className="panel-card signin-card hoh-hero-grid hoh-specular">
        <SignInCardContent
          {...props}
          title="Sign in to HansOnHub"
          subtitle="Open your Control Portal."
        />
      </div>
    </section>
  );
}
