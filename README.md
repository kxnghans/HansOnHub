# HansOnHub

Hands-off browser sessions for AI agents. Let any local or remote MCP client check websites you sign in to on your computer without handing over passwords or cookies. 1Password holds your credentials, Executor connects your APIs, and Tailscale connects your machines; HansOnHub is the browser layer for logged-in sites that have no usable API.

> [!NOTE]
> **Self-hosted beta.** HansOnHub is verified locally on Windows from source, the compiled binary (`dist/hansonhub.exe`), and the published npm package `@hansonhub/cli`, with automated CI checks across Ubuntu, macOS, and Windows ([ci.yml](.github/workflows/ci.yml)) and a tag-triggered cross-OS binary and npm OIDC release workflow ([release.yml](.github/workflows/release.yml)). Physical macOS, Linux, and fresh Windows hardware checks and hosted Always-On Cloud browsers remain open. See [delivery status](docs/checklist.md).

CLI command: `hansonhub` (npm package `@hansonhub/cli`; live domain [hansonhub.dev](https://hansonhub.dev)).

## Quick start

Requires [Bun](https://bun.sh) (>=1.2.0) and a local copy of Chromium, Google Chrome, or Microsoft Edge.

Run immediately via npm:

```bash
npx @hansonhub/cli@beta init --auto
```

Or install globally so `hansonhub` is on your PATH:

```bash
npm install -g @hansonhub/cli@beta
hansonhub up
```

From a source checkout:

```bash
git clone https://github.com/kxnghans/HansOnHub.git
cd HansOnHub
bun install
bun run cli -- init --auto
```

`hansonhub init --auto` starts the loopback daemon at `127.0.0.1:4321`, creates a `default` guest profile and an MCP client if none exist, detects local Claude Code, Cursor, and Codex configs, and prints the Guest Console link along with working Streamable HTTP and stdio MCP config (including a one-time `hsn_` bearer token on first client creation).

Check local setup, manage config, run 1-command BYO tunnels, rotate tokens, manage profiles, pause traffic, or pair a remote node:

```bash
hansonhub doctor --fix
hansonhub up --tunnel tailscale
hansonhub token rotate <client-id>
hansonhub profile attach <id> --cdp http://127.0.0.1:9222
hansonhub profile clear-cookies <id> https://example.com
hansonhub pause
hansonhub config list --json
hansonhub blocked --json
hansonhub service install --dry-run --json
hansonhub update --check
hansonhub login
hansonhub pair --json
hansonhub cloud status --json
hansonhub relay status --json
```

To build the standalone Windows executable instead of running with Bun, run `bun run build:exe`, then invoke `.\dist\hansonhub.exe up` or `.\dist\hansonhub.exe doctor --json`.

Guest mode is the default, makes zero outbound network calls, and triggers zero OS keychain prompts. For cloud or remote MCP clients (Executor, Claude, Cursor, Codex), run `hansonhub login` once to pair your node through the Control Portal (`https://hansonhub.dev/console`) and standalone sign-in (`https://hansonhub.dev/signin`) into your OS keychain, then point any OAuth 2.1 MCP client at `https://relay.hansonhub.dev/mcp` (a hosted zero-retention relay bridge to your local browsers, with cookies staying on your machine) or expose your daemon directly over your own tunnel with `hansonhub up --tunnel tailscale | cloudflared | ngrok`. Optional Supabase, relay, and approval alert webhook settings live in `HANSONHUB_HOME/config.json` plus your OS keychain (managed via `hansonhub config`, `hansonhub login`, or `hansonhub pair`) or via `HANSONHUB_*` environment variables in [.env.example](.env.example).

## Links

- [Agent skill (`SKILL.md`)](skills/hansonhub/SKILL.md) (`npx skills add kxnghans/HansOnHub`)
- [User guide](guides/README.md)
- [Developer docs](docs/README.md)
- [Public site and Control Portal](https://hansonhub.dev)
- [Universal OAuth 2.1 MCP Relay](https://relay.hansonhub.dev/health)

Built by HansOnHub. Open-source MIT core (`src/`, `relay/`, `docs/`): [LICENSE](LICENSE). The hosted website (`https://hansonhub.dev`), Control Portal, and commercial cloud services live in a separate private repository.
