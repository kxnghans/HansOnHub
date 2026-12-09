# HansOnHub

Let your AI assistant check a site you have signed in to.

Say you are waiting for an export in a vendor portal. With HansOnHub, you sign in on your computer inside a dedicated browser profile, allow your assistant to access that specific origin, and ask whether the export is ready. You choose which sites and actions are permitted. Your passwords and session cookies stay with your local browser.

> [!NOTE]
> The Phase 1 local MVP is verified on Windows (source and compiled executable), and the opt-in Phase 2 Supabase control-plane schema and sanitized sync client are implemented. Guest Mode stays offline by default with zero outbound cloud calls. Cross-platform packaging (macOS and Linux), Executor dogfooding, the Cloudflare remote relay, and the hosted web dashboard are tracked in the [delivery checklist](docs/checklist.md).

## Quick start (local source)

Requires [Bun](https://bun.sh) and a locally installed Chromium, Google Chrome, or Microsoft Edge browser.

```bash
bun install
bun run cli up
```

`hanson up` starts the loopback daemon on `127.0.0.1:4321`, creates a default guest browser profile and MCP client token if missing, and prints the local Guest Dashboard URL alongside Streamable HTTP (`http://127.0.0.1:4321/mcp`) and stdio (`hanson mcp --client <id>`) MCP config snippets.

Run secret-free local diagnostics and check Guest vs Connected cloud status:

```bash
bun run cli doctor --json
bun run cli cloud status --json
```

Optional Phase 2 Supabase variables are documented in [.env.example](.env.example). Leave them unset to stay strictly in local Guest Mode.

## Learn more

- [Public website](https://hansonhub.pages.dev) (source in [site/](site/index.html)) showcases the interactive request flow, quick start, recipes, security model, releases, and roadmap.
- [User guide](guides/README.md) covers local setup, sign-in and privacy boundaries, and sharing a workflow.
- [Developer docs](docs/README.md) covers product requirements, architecture, linting rules, and the delivery checklist.

HansOnHub is available under the [MIT License](LICENSE).
