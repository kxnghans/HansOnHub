import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { LiveChallengeBanner } from "../../portal/src/components/LiveChallengeBanner";
import { extractClipboardReadResult } from "../../portal/src/components/Recovery";
import { BitwardenSetup } from "../../portal/src/components/BitwardenSetup";
import { AccountView } from "../../portal/src/views/AccountView";
import type { PortalAdapter, PortalLiveChallenge } from "../../portal/src/types";

describe("Portal payment_fill challenge banner", () => {
  test("renders merchant origin, masked card, expiry, amount hint, and Deny / Fill card controls", () => {
    const challenge: PortalLiveChallenge = {
      id: "chg_pay_1",
      kind: "payment_fill",
      clientId: "claude",
      profileId: "work",
      origin: "https://checkout.stripe.com",
      domain: "checkout.stripe.com",
      paymentHandle: "pm_bw_1234567890abcdef",
      provider: "bitwarden",
      brand: "Visa",
      last4: "4242",
      expMonth: "04",
      expYear: "2028",
      label: "Work Visa",
      amountHint: "$49.00",
      merchantHint: "Acme SaaS",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };

    const html = renderToStaticMarkup(
      createElement(LiveChallengeBanner, {
        challenges: [challenge],
        adapter: { mode: "cloud", respondChallenge: async () => {} } as unknown as PortalAdapter,
        formatClientName: () => "Claude Desktop",
        onRefresh: () => {},
      }),
    );

    expect(html).toContain("Fill payment card");
    expect(html).toContain("checkout.stripe.com");
    expect(html).toContain("Acme SaaS");
    expect(html).toContain("Visa •••• 4242");
    expect(html).toContain("Exp 04/28");
    expect(html).toContain("$49.00");
    expect(html).toContain("Deny");
    expect(html).toContain("Fill card");
  });
});

describe("AccountView unified Vaults section", () => {
  test("unifies passwords, secrets, and payment bridges in one Vaults section with capability icons and no duplicate providers", () => {
    const adapter = {
      mode: "local",
      loadSnapshot: async () => {
        throw new Error("unused");
      },
      listPresets: async () => [],
      applyPreset: async () => {},
      setPaused: async () => {},
      setTelemetryEnabled: async () => {},
      revokeClient: async () => {},
      addReviewedSite: async () => {},
      grantOrigin: async () => {},
      updatePolicyTier: async () => {},
      revokePolicy: async () => {},
      convertPolicyScope: async () => {},
      decideApproval: async () => {},
      decideProposal: async () => {},
      decideSettingProposal: async () => {},
      setHubControls: async () => {},
      setProfileControls: async () => {},
      setNodeKeepAwake: async () => {},
      exportPrivacyData: async () => ({}),
      purgeOrResetData: async () => {},
    } as PortalAdapter;

    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { href: "http://127.0.0.1:43120/", search: "" },
    };
    let html = "";
    try {
      html = renderToStaticMarkup(
        createElement(AccountView, {
          refresh: async () => {},
          adapter,
          profiles: [],
          navigate: () => {},
          mode: "local",
          account: {
            id: "local-guest",
            email: null,
            displayName: "Operator",
            username: "operator",
            providers: [],
            hasPassword: false,
            createdAt: null,
          },
          status: {
            connected: true,
            mode: "local",
            version: "0.1.0-beta.18",
            endpoint: "http://127.0.0.1:43120/mcp",
            paused: false,
            telemetryEnabled: false,
            detectedVaults: [],
            detectedPayments: [
              { id: "bitwarden", label: "Bitwarden Cards", installed: true, state: "ready", configured: true, cardCount: 2, verification: "verified" },
              { id: "1password", label: "1Password Cards", installed: false, state: "not_installed", configured: false, verification: "unverified" },
              { id: "stripe_link", label: "Stripe Link", installed: true, state: "ready", configured: true, verification: "verified" },
            ],
          },
          nodes: [{ id: "local-node", name: "Local", platform: "darwin", daemonVersion: "0.1.0-beta.18", status: "online", transport: "local", lastSeenAt: null }],
          clients: [],
          busy: false,
          onRevokeClient: async () => {},
          onOpenConnectClient: () => {},
          onCopy: () => {},
        }),
      );
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }

    expect(html).toContain('id="vaults"');
    expect(html).not.toContain('id="payments"');
    expect(html).not.toContain("Bitwarden Cards");
    expect(html).not.toContain("1Password Cards");
    expect(html).toContain(">Vaults<");
    expect(html).toContain("Passwords");
    expect(html).toContain("Secrets");
    expect(html).toContain("Payments");
    expect(html).toContain("Bitwarden");
    expect(html).toContain("2 cards");
    expect(html).toContain("1Password");
    expect(html).toContain("Stripe Link");
    expect(html).toContain("Follows Payments control");
    expect(html).toContain("Add custom vault");
    expect(html).toContain("No custom vaults yet");
    expect(html).not.toContain("<strong>Custom vault</strong>");
    expect(html).not.toContain(">Not checked</span>");
    expect(html).toContain("Ready (2 cards)");
    expect(html).not.toContain("Add vault<");
  });

  test("collapses unconfigured vaults behind Add vault once at least one vault is configured", () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { protocol: "http:", hostname: "127.0.0.1", search: "", href: "http://127.0.0.1:43120/" },
      history: { replaceState: () => {} },
    };
    let html = "";
    try {
      html = renderToStaticMarkup(
        createElement(AccountView, {
          refresh: async () => {},
          adapter: { mode: "local" } as PortalAdapter,
          profiles: [],
          navigate: () => {},
          mode: "local",
          account: {
            id: "local-guest",
            email: null,
            displayName: "Local Operator",
            username: "operator",
            providers: [],
            hasPassword: false,
            createdAt: null,
          },
          status: {
            connected: true,
            mode: "local",
            version: "0.1.0-beta.5",
            endpoint: "http://127.0.0.1:43120/mcp",
            paused: false,
            telemetryEnabled: false,
            detectedVaults: [
              { id: "bitwarden", label: "Bitwarden", installed: true, state: "ready", configured: true, verification: "verified" },
              { id: "1password", label: "1Password", installed: false, state: "not_installed", configured: false },
            ],
            detectedPayments: [],
          },
          nodes: [{ id: "local-node", name: "Local", platform: "darwin", daemonVersion: "0.1.0-beta.5", status: "online", transport: "local", lastSeenAt: null }],
          clients: [],
          busy: false,
          onRevokeClient: async () => {},
          onOpenConnectClient: () => {},
          onCopy: () => {},
        }),
      );
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }

    expect(html).toContain("Bitwarden");
    expect(html).toContain("Add vault");
    expect(html).not.toContain("Add vaults");
    expect(html).not.toContain("1Password");
    expect(html).not.toContain("KeePassXC");
    expect(html).not.toContain("Add custom vault");
  });
});

describe("Takeover clipboard response extraction", () => {
  test("extractClipboardReadResult parses flat, nested, and redacted responses cleanly", () => {
    expect(extractClipboardReadResult({ ok: true, copiedText: "abc" })).toEqual({
      copiedText: "abc",
      redacted: false,
    });
    expect(extractClipboardReadResult({ data: { frame: null, copiedText: "nested" } })).toEqual({
      copiedText: "nested",
      redacted: false,
    });
    expect(extractClipboardReadResult({ ok: true, copiedText: "leak", redacted: true })).toEqual({
      copiedText: "",
      redacted: true,
    });
  });
});

test("Bitwarden setup requests only the fields required by the current CLI state", () => {
  const render = (configured: boolean, signedOut: boolean) => renderToStaticMarkup(createElement(BitwardenSetup, {
    provider: { id: "bitwarden", label: "Bitwarden", installed: true, configured,
      ...(signedOut ? { diagnostic: "unauthenticated" as const } : { state: "locked" as const }) },
    connect: async () => {}, refresh: async () => {},
  }));
  expect(render(false, false)).not.toContain('type="password"');
  expect(render(true, true)).toContain('type="email"');
  expect(render(true, true)).toContain("Sign in to Bitwarden");
  expect(render(true, false)).not.toContain('type="email"');
  expect(render(true, false)).toContain("Unlock Bitwarden");
});
