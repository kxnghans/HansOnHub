# HansOnHub

Sign in once in your normal Chromium browser and let local or remote MCP agents reuse that live session without handing over passwords or cookies. Because traffic runs through your real local browser profile instead of a headless datacenter scraper, sites see your normal session and trigger far fewer bot blocks. Everything stays yours on your machine: cookies and profiles never leave your computer, blocklist defaults let agents `Read` and `Write` right away while keeping `Files` and `Submit & delete` off by default (with Strict Mode site allowlisting one toggle away), local password vaults (1Password, Bitwarden, Infisical, KeePassXC) recover expired sessions quietly before escalating to Remote Interactive Takeover, and the optional managed relay passes traffic through with zero payload storage. 1Password holds your credentials, Executor connects your APIs, and Tailscale connects your machines; HansOnHub is the browser layer for logged-in sites that have no usable API.

> [!NOTE]
> **Self-hosted beta.** `@hansonhub/cli` `0.1.0-beta.15` is the current beta release on npm via GitHub Actions trusted publishing. HansOnHub is verified locally on Windows and macOS (source, compiled binary `dist/hansonhub.exe`, and live Relay + Infisical vault sign-in), with automated CI checks on Ubuntu, macOS, and Windows ([ci.yml](.github/workflows/ci.yml)) and a tag-triggered release workflow ([release.yml](.github/workflows/release.yml)). Physical Linux hardware checks and full Google Photos upload QA remain open. See [delivery status](docs/checklist.md).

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

Check local setup, manage config, run 1-command Custom tunnels, rotate tokens, manage profiles, pause traffic, or pair a remote node:

The CLI talks to the daemon on port 4321 by default. Pass `hansonhub doctor --port <n>` (or set `HANSONHUB_PORT=<n>` for doctor and other commands) when the daemon runs on another port.

```bash
hansonhub doctor --fix
hansonhub doctor --port 4322 --json
hansonhub up --tunnel tailscale
hansonhub token rotate <client-id>
hansonhub profile attach <id> --cdp http://127.0.0.1:9222
hansonhub profile clear-cookies <id> https://example.com
hansonhub pause
hansonhub config list --json
hansonhub vault status --json
hansonhub blocked --json
hansonhub service install --dry-run --json
hansonhub update --check
hansonhub login
hansonhub pair --json
hansonhub cloud status --json
hansonhub relay status --json
```

For startup at sign-in, recovery, and the difference between daemon stop and uninstall, see [Background daemon setup](guides/background-daemon.md).

To build the standalone Windows executable instead of running with Bun, run `bun run build:exe`, then invoke `.\dist\hansonhub.exe up` or `.\dist\hansonhub.exe doctor --json`.

Guest mode is the default. It makes no outbound network calls and triggers no OS keychain prompts. For remote MCP clients (Executor, Claude, Cursor, Codex, T3 Code), run `hansonhub login` once to pair your node through the Control Portal (`https://hansonhub.dev/portal/`). Hosted pairing stores a 30-day revocable node secret in your OS keychain (rotated automatically when fewer than 7 days remain while active) for relay and cloud sync rather than an operator session; operator tokens remain supported for manual setup. If the daemon is running, run `hansonhub stop` then `hansonhub up` to load the pairing. Point any OAuth 2.1 MCP client at `https://relay.hansonhub.dev/mcp` (a zero-retention relay bridge with rotating `refresh_token` grants while cookies stay on your machine), or expose your daemon over your own tunnel with `hansonhub up --tunnel tailscale | cloudflared | ngrok`. Optional Supabase, relay, and approval alert webhook settings live in `HANSONHUB_HOME/config.json` and your OS keychain (managed via `hansonhub config`, `hansonhub login`, or `hansonhub pair`) or via `HANSONHUB_*` environment variables in [.env.example](.env.example).

## Links

- [Product principles](docs/PRINCIPLES.md) *(source of truth — do not modify during automated passes unless explicitly requested)*
- [Agent skill (`SKILL.md`)](skills/hansonhub/SKILL.md) (`npx skills add kxnghans/HansOnHub`)
- [User guide](guides/README.md)
- [Developer docs](docs/README.md)
- [Public site and Control Portal](https://hansonhub.dev)
- [Universal OAuth 2.1 MCP Relay](https://relay.hansonhub.dev/health)

Built by HansOnHub. Open-source MIT core (`src/`, `portal/`, `relay/`, `docs/`): [LICENSE](LICENSE). The hosted website (`https://hansonhub.dev`), commercial billing Functions, and Supabase migrations live in private `kxnghans/hansonhub-cloud`.
