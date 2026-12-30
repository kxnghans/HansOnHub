import { useState, type FormEvent } from "react";
import { Button, Card, Input } from "@hansonhub/ui";
import type { CloudEnvKey, PortalAdapter, PortalAuthState } from "../types";
import { isLoopbackHostname, isProductionHostname } from "../utils/runtime-config";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

const GUEST_CONSOLE_STORAGE_KEY = "hansonhub.guestConsoleUrl";
const DEFAULT_GUEST_CONSOLE_URL = "http://localhost:4321";

export function normalizeGuestConsoleUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_GUEST_CONSOLE_URL;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === "https:") {
    return parsed.origin;
  }
  if (parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname)) {
    return parsed.origin;
  }
  return null;
}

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
  onCopy?: (text: string, label: string) => void;
}

export interface SignInCardContentProps extends SignInFormProps {
  title: string;
  subtitle: string;
  footnote?: string;
  primaryEmailSubmit?: boolean;
  headingAs?: "h1" | "h2";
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
  headingAs = "h2",
}: SignInCardContentProps) {
  const Heading = headingAs;
  const showEnvSwitcher =
    Boolean(onSwitchEnv) &&
    typeof window !== "undefined" &&
    !isProductionHostname(window.location.hostname);

  const hasOAuth = (auth.googleEnabled || auth.githubEnabled) && Boolean(adapter.startOAuth);

  return (
    <>
      <div className="signin-brand-row">
        <Heading className="signin-title">{title}</Heading>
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
            <Button
              type="button"
              variant={primaryEmailSubmit ? "secondary" : "primary"}
              className="h-10 w-full"
              onClick={() => adapter.startOAuth?.("google")}
            >
              <PortalIcon name="google" size={16} />
              <span>Continue with Google</span>
            </Button>
          )}
          {auth.githubEnabled && adapter.startOAuth && (
            <Button
              type="button"
              variant="secondary"
              className="h-10 w-full"
              onClick={() => adapter.startOAuth?.("github")}
            >
              <PortalIcon name="github" size={16} />
              <span>Continue with GitHub</span>
            </Button>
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
          <Input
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
          <Input
            type="password"
            autoComplete="current-password"
            required
            placeholder="At least 8 characters"
            value={passwordInput}
            onChange={(e) => onPasswordChange(e.target.value)}
          />
        </label>

        <Button
          type="submit"
          variant={primaryEmailSubmit ? "primary" : "secondary"}
          className="h-10 w-full"
          disabled={signingIn}
        >
          <PortalIcon name="mail" size={15} />
          <span>{signingIn ? "Signing in..." : "Sign in"}</span>
        </Button>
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
              { value: "prod", label: "Stable", tone: "accent" },
              { value: "qa", label: "Beta", tone: "approve" },
            ]}
          />
        </div>
      )}
    </>
  );
}

export function SignInScreen(props: SignInScreenProps) {
  const [guestOpen, setGuestOpen] = useState(false);
  const [guestUrl, setGuestUrl] = useState(() => {
    try {
      const saved = window.localStorage.getItem(GUEST_CONSOLE_STORAGE_KEY);
      if (saved && normalizeGuestConsoleUrl(saved)) return saved;
    } catch {
      // Ignore unavailable storage.
    }
    return DEFAULT_GUEST_CONSOLE_URL;
  });
  const [guestError, setGuestError] = useState<string | null>(null);

  const handleOpenGuest = (event: FormEvent) => {
    event.preventDefault();
    const safeUrl = normalizeGuestConsoleUrl(guestUrl);
    if (!safeUrl) {
      setGuestError("Use http://localhost:4321 or an https:// Tailscale or tunnel URL.");
      return;
    }
    setGuestError(null);
    try {
      window.localStorage.setItem(GUEST_CONSOLE_STORAGE_KEY, safeUrl);
    } catch {
      // Ignore unavailable storage.
    }
    window.open(safeUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <section className="signin-stage">
      <Card heroGrid className="signin-card">
        <SignInCardContent
          {...props}
          title="Sign in to HansOnHub"
          subtitle="Open your Control Portal."
          headingAs="h1"
        />

        <div className="divider-label">
          <span>Or stay off the grid</span>
        </div>

        <Button
          type="button"
          variant="secondary"
          className="h-10 w-full"
          aria-expanded={guestOpen}
          aria-controls="guest-mode-panel"
          onClick={() => {
            setGuestError(null);
            setGuestOpen((prev) => !prev);
          }}
        >
          <PortalIcon name="laptop" size={15} />
          <span>Continue as guest</span>
        </Button>

        {guestOpen && (
          <div id="guest-mode-panel" className="guest-mode-panel">
            <p className="card-sub">
              Manage your local browser, vaults, and Tailscale or tunnel peer devices directly on your machine with no cloud account. On first visit, run <code>hansonhub up</code> and open its printed bootstrap URL to set your local session cookie.
            </p>
            {guestError && (
              <div className="inline-alert is-danger" role="alert">
                <span>{guestError}</span>
              </div>
            )}
            <form className="form-stack" onSubmit={handleOpenGuest}>
              <label className="field-group">
                <span className="field-label">Guest Console URL</span>
                <Input
                  type="url"
                  placeholder={DEFAULT_GUEST_CONSOLE_URL}
                  value={guestUrl}
                  onChange={(e) => setGuestUrl(e.target.value)}
                />
              </label>
              <Button type="submit" variant="secondary" className="h-9 w-full">
                <PortalIcon name="globe" size={14} />
                <span>Open Guest Console</span>
              </Button>
            </form>
            <div className="guest-cmd-list">
              <div className="readonly-well">
                <code className="mono-truncate">hansonhub up</code>
                {props.onCopy && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => props.onCopy?.("hansonhub up", "Guest launch command")}
                  >
                    <PortalIcon name="copy" size={13} />
                    <span>Copy</span>
                  </Button>
                )}
              </div>
              <div className="readonly-well">
                <code className="mono-truncate">hansonhub up --tunnel tailscale</code>
                {props.onCopy && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => props.onCopy?.("hansonhub up --tunnel tailscale", "Tailscale command")}
                  >
                    <PortalIcon name="copy" size={13} />
                    <span>Copy</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}
