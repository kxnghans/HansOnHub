# HansOnHub

Hands-off browser sessions for AI agents. Let any local or remote MCP client check websites you sign in to on your computer without handing over passwords or cookies. 1Password holds your credentials, Executor connects your APIs, and Tailscale connects your machines; HansOnHub is the missing browser layer for logged-in sites that have no usable API.

> [!NOTE]
> **Self-hosted beta.** HansOnHub is verified locally on Windows from source and the compiled binary (`dist/hansonhub.exe`), with automated CI checks across Ubuntu, macOS, and Windows ([ci.yml](.github/workflows/ci.yml)) and a tag-triggered cross-OS binary release workflow ([release.yml](.github/workflows/release.yml)). Real macOS and Linux hardware runs, public npm publication, the first tagged GitHub release (`v0.1.0-beta.1`), and hosted Always-On Cloud browsers are still open. See [delivery status](docs/checklist.md).

CLI command: `hansonhub` (package `hansonhub`; target domain `HansOn.Hub`).

## Quick start

Requires [Bun](https://bun.sh) and a local copy of Chromium, Google Chrome, or Microsoft Edge.

From a source checkout:

```bash
git clone https://github.com/kxnghans/HansOnHub.git
cd HansOnHub
bun install
bun run cli -- init --auto
```

Or launch directly with `bun run cli -- up` (and once published to npm, `npx hansonhub up` or `npx hansonhub init --auto`).

`hansonhub init --auto` starts the loopback daemon at `127.0.0.1:4321`, creates a `default` guest profile and an MCP client if none exist, detects local Claude Code, Cursor, and Codex configs, and prints the Guest Console link along with working Streamable HTTP and stdio MCP config (including a one-time `hsn_` bearer token on first client creation).

Check local setup, manage config, pair a remote node in one command, or inspect daemon and service status:

```bash
bun run cli -- doctor --fix
bun run cli -- config list --json
bun run cli -- blocked --json
bun run cli -- service install --dry-run --json
bun run cli -- update --check
bun run cli -- login
bun run cli -- pair --json
bun run cli -- cloud status --json
bun run cli -- relay status --json
```

To build the standalone Windows executable instead of running from source, run `bun run build:exe`, then invoke `.\dist\hansonhub.exe up` or `.\dist\hansonhub.exe doctor --json`.

Guest mode is the default, makes zero outbound network calls, and triggers zero OS keychain prompts. For remote MCP clients (Executor, Claude, Cursor, Codex), run `hansonhub login` once to pair your node through the Hosted Beta Console (`https://hansonhub.pages.dev/#console`) into your OS keychain, then point any OAuth 2.1 MCP client at the universal endpoint `https://hansonhub-relay.hansoncreation.workers.dev/mcp`. Optional Supabase, relay, and approval alert webhook settings live in `HANSONHUB_HOME/config.json` plus your OS keychain (managed via `hansonhub config`, `hansonhub login`, or `hansonhub pair`) or via `HANSONHUB_*` environment variables in [.env.example](.env.example).

## Links

- [User guide](guides/README.md)
- [Developer docs](docs/README.md)
- [Public site and Hosted Beta Console](https://hansonhub.pages.dev) (target brand domain: `HansOn.Hub`)

Built by HansOnHub. MIT License: [LICENSE](LICENSE).
