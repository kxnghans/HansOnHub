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

<p align="center">Give AI clients scoped access to your signed-in browser sessions. Browser profiles, cookies, and vault secrets stay on your device.</p>

<p align="center">
  <a href="https://hansonhub.dev"><strong>Website</strong></a> ·
  <a href="https://hansonhub.dev/portal/">Control Portal</a> ·
  <a href="./guides/README.md">User Guide</a> ·
  <a href="./docs/README.md">Developer Docs</a> ·
  <a href="https://github.com/kxnghans/HansOnHub/releases">Releases</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/how-it-works-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/readme/how-it-works-light.svg" />
    <img src="./.github/readme/how-it-works-light.svg" width="100%" alt="AI clients connect by local HTTP or stdio, HansOn Relay, or a custom tunnel. Hub enforces policy on the browser host before using isolated Chromium sessions." />
  </picture>
</p>

## Quick start

1. **Start Hub on the browser host.** Install Node.js 18+ and Chrome, Chromium, Brave, or Edge. Supported platforms use prebuilt native binaries with no Bun install required (Bun 1.2+ is used as fallback or from source). Run:

   ```bash
   npx @hansonhub/cli init --auto
   ```

   For the Beta lane, use `npx @hansonhub/cli@beta init --auto`. The CLI creates a default profile and local client, then prints the local Control Portal link and client snippets. Guest Mode needs no account, hosted Relay, or cloud sync.

2. **Connect your MCP client.** Choose a transport supported by your client.

   | Connection | Endpoint and authorization | Setup |
   | --- | --- | --- |
   | Same device | Streamable HTTP at `http://127.0.0.1:4321/mcp` with a local bearer token, or stdio with an active client ID | [Local setup](guides/README.md#local-setup-guest-mode) |
   | Managed remote | `https://relay.hansonhub.dev/mcp` with OAuth 2.1 client consent and a paired Hub node | [Relay setup](guides/remote-client-setup.md) |
   | Custom tunnel | Your operator-managed HTTPS tunnel with the Hub client's bearer token | [Private tunnel setup](guides/README.md#configuration-byo-tunnels-and-background-service) |

3. **Verify a harmless read.** List profiles, choose a visible non-protected profile, navigate to an allowed public test page such as `https://example.com`, and have the client read its title. A public first read needs no website sign-in or vault.

## Controls and data

- **Permissions follow the connection and site.** Hub resolves Global → Device → Profile → Site / Client controls. Read and Write start on in standard Chrome, Files and Submit & delete start off, Pop-ups defaults to Auto, and Secrets & sign-in and Payments default to Ask. Once Files is on, transfers up to 5 GiB run automatically and larger files request Portal approval. Ask actions pause, blocked actions never run, and Strict Mode enforces per-origin allowlists and worker isolation.
- **The browser runs on the Hub host.** Relay forwards permitted MCP traffic in memory without storing browser payloads. Permitted page results reach the client; paired devices sync only non-secret control-plane metadata. See [data boundaries](docs/architecture.md#data-and-permissions).
- **You control sign-in and sensitive forms.** Bound local vaults fill credentials without exposing them to agents. Use Portal cards for 2FA (`request_verification`) and encrypted multi-field forms (`Complete form`), or WebP/WebRTC Take Over for passkeys and anti-bot walls (typed and pasted input is end-to-end encrypted to the host).
- **The tool catalog follows scope.** Query `tools/list` for a client's active tools. Files, Skills, and Advanced tools depend on profile and client controls. HansOn Cloud and HansOn Teams remain waitlist offerings.

## Documentation

### User guides (`guides/`)

- [User guide](guides/README.md): setup, off-the-grid Guest Mode, permissions, profiles, vaults, and data boundaries
- [Connect a remote AI client](guides/remote-client-setup.md): Claude Code, Cursor, T3 Code, Codex, Executor, and OAuth 2.1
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

The current stable release is [`v0.1.1`](https://github.com/kxnghans/HansOnHub/releases/tag/v0.1.1) (`@hansonhub/cli@latest`; Beta builds ship on `@hansonhub/cli@beta`). Verify npm dist-tags, Ed25519 manifest signatures, and device acceptance with the [release handoff](docs/launch-release-handoff.md).

The open-source core (`src/`, `packages/`, `portal/`, `relay/`, `guides/`, `docs/`) is licensed under the [MIT License](LICENSE). The hosted website (`https://hansonhub.dev`), Edge Worker billing handlers, and Supabase migrations live in private `kxnghans/hansonhub-cloud`.
