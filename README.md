<p align="center">
  <a href="https://hansonhub.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/logo-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./.github/readme/logo-light.svg" />
      <img src="./.github/readme/logo-light.svg" width="80" height="80" alt="HansOnHub logo" />
    </picture>
  </a>
</p>

<h1 align="center">HansOnHub</h1>

<p align="center">Give AI clients scoped access to your signed-in browser sessions. Cookies and vault secrets stay on your device.</p>

<p align="center">
  <a href="https://hansonhub.dev"><strong>Website</strong></a> ·
  <a href="https://hansonhub.dev/portal/">Control Portal</a> ·
  <a href="./guides/README.md">User Guide</a> ·
  <a href="./docs/README.md">Developer Docs</a> ·
  <a href="https://github.com/kxnghans/HansOnHub/releases">Releases</a>
</p>

<p align="center">
  <a href="https://hansonhub.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/hero-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./.github/readme/hero-light.png" />
      <img src="./.github/readme/hero-light.png" width="100%" alt="HansOnHub routes AI clients through a local policy gate at 127.0.0.1 to your signed-in browser sessions" />
    </picture>
  </a>
</p>

Half of daily work still lives behind browser logins that have no usable API: billing portals, vendor dashboards, medical portals, and internal admin panels. HansOnHub runs a local daemon on your device that lets any MCP client (Claude Code, T3 Code, Cursor, Codex, Executor, or your own agent) reuse your real Chromium sessions behind a policy gate.

Traffic runs through your own browser profile and home IP, so sites see a normal signed-in session.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/how-it-works-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/readme/how-it-works-light.svg" />
    <img src="./.github/readme/how-it-works-light.svg" width="100%" alt="Flow diagram: Any MCP client connects locally or through HansOn Relay to the local HansOnHub daemon, policy gate, local vaults, and real Chromium browser profiles" />
  </picture>
</p>

## What you get

- **Real sessions, local cookies.** Browser profiles, cookies, and storage stay on your device. Even the optional hosted relay (`relay.hansonhub.dev`) passes small JSON commands in memory with zero payload storage.
- **Useful by default, strict on demand.** Policies inherit cleanly from `Global > Device > Profile > Site / Client`. By default, `Read` and `Write` are on while `Files` and `Submit & delete` stay off. Flip Strict Mode on any time for per-origin allowlisting.
- **Any MCP client, one endpoint.** Connect locally over Streamable HTTP (`127.0.0.1:4321/mcp`) or stdio, expose your daemon over your own tunnel (`tailscale`, `cloudflared`, `ngrok`), or pair once with `hansonhub login` to connect remote OAuth 2.1 clients through `https://relay.hansonhub.dev/mcp`.
- **Local password vaults with blind injection.** Connect 1Password, Bitwarden, Infisical, KeePassXC, or a custom local CLI/MCP bridge. Clients see non-secret account labels only; the local daemon fills passwords directly into the page so secrets never enter model context.
- **Remote Takeover when a human is needed.** When a site requires 2FA, a passkey, or a CAPTCHA, HansOnHub pauses and opens a live interactive browser view in the Control Portal so you can finish sign-in from your phone or laptop. Typed and pasted text is end-to-end encrypted to your local device before crossing the relay.
- **Lean, tiered MCP surface.** Core browsing and session tools stay small to protect agent context, while file staging and advanced diagnostics stay opt-in per profile or client.

## Quick start

Requires a local installation of Chromium, Google Chrome, Brave, or Microsoft Edge. Prebuilt native binaries install automatically via `npx @hansonhub/cli@beta` (no Bun required for end users; [Bun](https://bun.sh) `>=1.2.0` is only needed when building from source).

Run directly with `npx`:

```bash
npx @hansonhub/cli@beta init --auto
```

Or install globally so `hansonhub` is on your PATH:

```bash
npm install -g @hansonhub/cli@beta
hansonhub up
```

`init --auto` starts the local daemon at `127.0.0.1:4321`, creates a `default` browser profile and an MCP client, detects local Claude Code, Cursor, and Codex configs, and prints your local Control Portal link along with Streamable HTTP and stdio config snippets. Guest mode runs 100% locally with no HansOnHub account, zero outbound network calls, and zero OS keychain prompts.

To teach agents HansOnHub's tools, vault flow, and approval handoffs automatically, install the bundled skill:

```bash
npx skills add kxnghans/HansOnHub
```

### Build from source

```bash
git clone https://github.com/kxnghans/HansOnHub.git
cd HansOnHub
bun install
bun run cli -- init --auto
```

On Windows, you can also compile a standalone executable with `bun run build:exe` and run `.\dist\hansonhub.exe up`.

## Connect an MCP client

### Local (same device, offline)

Use the Streamable HTTP snippet printed on first run (with your one-time `hsn_` bearer token) or stdio (`hansonhub mcp --client <client-id>`). Create or rotate client tokens any time with `hansonhub token create <name>` and `hansonhub token rotate <client-id>`.

### Remote (from another machine, phone, or cloud agent)

Pair your device once through the Control Portal (`/portal/pair`):

```bash
hansonhub login
hansonhub up
```

Then add `https://relay.hansonhub.dev/mcp` in Claude Code, T3 Code, Cursor, Codex, Executor, or any OAuth 2.1 MCP client and approve the consent screen. See [Connect a remote AI client](guides/remote-client-setup.md) for client-specific commands.

If you prefer zero hosted relay, expose your local daemon over your own tunnel:

```bash
hansonhub up --tunnel tailscale   # or: cloudflared | ngrok
```

## Ways to run

| Mode | Where Chrome runs | Best for | Guide |
| --- | --- | --- | --- |
| **HansOnHub (Local / Guest)** | Your device | Zero-account local agents over `127.0.0.1:4321/mcp` or stdio | [User Guide](guides/README.md) |
| **BYO Tunnel** | Your device | Remote agents over your own Tailscale, Cloudflare Tunnel, or ngrok URL | [Hybrid VPS + Tailscale](guides/hybrid-vps-tailscale.md) |
| **HansOn Relay** | Your device + hosted bridge | One OAuth 2.1 URL (`relay.hansonhub.dev/mcp`) and mobile 1-tap approvals | [Remote client setup](guides/remote-client-setup.md) |
| **HansOn Cloud** *(Waitlist)* | Hosted 24/7 Chromium | Always-on browser sessions with a dedicated static ISP IP | [hansonhub.dev/pricing](https://hansonhub.dev/pricing) |

## Common CLI commands

The CLI talks to the local daemon on port `4321` by default (override with `--port <n>` or `HANSONHUB_PORT=<n>`).

```bash
# Start, pair, and inspect
hansonhub up
hansonhub login
hansonhub status
hansonhub doctor --fix

# Profiles, vaults, and tokens
hansonhub profile attach <id> --name "Work" --cdp http://127.0.0.1:9222
hansonhub profile clear-cookies <id> --origin https://example.com
hansonhub vault status --json
hansonhub token rotate <client-id>

# Background service and controls
hansonhub service install --dry-run
hansonhub pause
hansonhub update --check
```

## Documentation

### User guides (`guides/`)

- [User guide](guides/README.md): setup, permissions, profiles, vaults, and data boundaries
- [Connect a remote AI client](guides/remote-client-setup.md): Claude Code, Cursor, T3 Code, Codex, Executor, and OAuth 2.1
- [T3 Code setup](guides/t3-code-setup.md): local HTTP and remote Relay setup
- [Background daemon setup](guides/background-daemon.md): startup at sign-in, recovery, and uninstall
- [Hybrid VPS + Tailscale Exit Node](guides/hybrid-vps-tailscale.md): run 24/7 on a VPS using your home IP

### Developer docs (`docs/`)

- [Developer docs index](docs/README.md)
- [Product principles](docs/PRINCIPLES.md)
- [Architecture](docs/architecture.md)
- [Extensible local vault bridge](docs/vault-bridge.md)
- [Delivery checklist](docs/checklist.md) and [open gaps](docs/review.md)
- [Agent skill (`SKILL.md`)](skills/hansonhub/SKILL.md)

## Status and license

`@hansonhub/cli` is currently in self-hosted beta (`0.1.0-beta.17`) on npm, tested in CI across Ubuntu, macOS, and Windows ([ci.yml](.github/workflows/ci.yml)) and verified live on macOS and Windows. See [delivery status](docs/checklist.md) for remaining platform checks.

The open-source core (`src/`, `packages/`, `portal/`, `relay/`, `guides/`, `docs/`) is licensed under the [MIT License](LICENSE). The hosted website (`https://hansonhub.dev`), billing Functions, and Supabase migrations live in private `kxnghans/hansonhub-cloud`.
