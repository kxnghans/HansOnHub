# HansOnHub

**Let your AI assistant check a site you have signed in to.**

Say you are waiting for an export in a vendor portal. With HansOnHub, you sign in on your computer inside a dedicated browser profile, allow your assistant to access that specific origin, and ask whether the export is ready. You choose which sites and actions are permitted. Your passwords and session cookies stay with your local browser.

> [!NOTE]
> Phase 1 Local MVP is implemented and verified on Windows (source and compiled executable). Cross-platform packaging (macOS/Linux), Executor dogfooding, and remote relay features are tracked in the [delivery checklist](docs/checklist.md).

## Quick start (local source)

Requires [Bun](https://bun.sh) and a locally installed Chromium, Google Chrome, or Microsoft Edge browser.

```bash
bun install
bun run cli up
```

`hanson up` starts the loopback daemon on `127.0.0.1:4321`, ensures a default guest browser profile and MCP client token exist, and prints the local Guest Dashboard URL along with Streamable HTTP (`http://127.0.0.1:4321/mcp`) and stdio (`hanson mcp --client <id>`) MCP config snippets.

Run local diagnostics without exposing secrets:

```bash
bun run cli doctor --json
```

## Learn more

- [User guide](guides/README.md) covers local setup, sign-in and privacy boundaries, and sharing a workflow.
- [Developer docs](docs/README.md) covers product requirements, architecture, linting rules, and the delivery checklist.

HansOnHub is available under the [MIT License](LICENSE).
