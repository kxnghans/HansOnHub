# HansOnHub

Hands-off browser sessions for AI agents. Let any local or remote MCP client check websites you sign in to on your computer without handing over passwords or cookies. 1Password holds your credentials, Executor connects your APIs, and Tailscale connects your machines; HansOnHub is the missing browser layer for logged-in sites that have no usable API.

> [!NOTE]
> **Local alpha.** HansOnHub is verified on Windows from source and the compiled binary (`dist/hansonhub.exe`). macOS, Linux, and fresh Windows installs are unverified, no npm package or tagged GitHub release exists yet, and the remote cloud beta is not ready for external testers. See [delivery status](docs/checklist.md).

CLI command: `hansonhub` (package `hansonhub`; target domain `HansOn.Hub`).

## Quick start

Requires [Bun](https://bun.sh) and a local copy of Chromium, Google Chrome, or Microsoft Edge.

```bash
git clone https://github.com/kxnghans/HansOnHub.git
cd HansOnHub
bun install
bun run cli -- up
```

`bun run cli -- up` starts the loopback daemon at `127.0.0.1:4321`, creates a `default` guest profile and an MCP client if none exist, and prints the Guest Console link along with Streamable HTTP and stdio MCP config (including a one-time `hsn_` bearer token on first client creation).

Check local setup, blocked companion origins, cloud config, or optional relay status:

```bash
bun run cli -- doctor --json
bun run cli -- blocked --json
bun run cli -- cloud status --json
bun run cli -- relay status --json
```

To build the standalone Windows executable instead of running from source, run `bun run build:exe`, then invoke `.\dist\hansonhub.exe up` or `.\dist\hansonhub.exe doctor --json`.

Guest mode is the default and makes zero outbound network calls. Optional Supabase and Cloudflare Workers relay settings live in [.env.example](.env.example).

## Links

- [User guide](guides/README.md)
- [Developer docs](docs/README.md)
- [Preview site](https://hansonhub.pages.dev) (target brand domain: `HansOn.Hub`)

Built by HansOnHub. MIT License: [LICENSE](LICENSE).
