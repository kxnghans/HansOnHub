# HansOnHub

Let your AI assistant check sites you sign in to on your computer. Sign in inside a dedicated browser profile, grant read access to that origin, and ask whether your export is ready. Your passwords and cookies stay in your local browser.

> [!NOTE]
> `v0.1.0` is verified on Windows from source and compiled binary (`dist/hanson.exe`), with multi-origin SPA companion grants, the optional Supabase control-plane foundation, and an opt-in zero-retention Cloudflare Workers relay. Guest mode stays offline by default. See [release status](docs/checklist.md).

## Quick start

Requires [Bun](https://bun.sh) and a local copy of Chromium, Google Chrome, or Microsoft Edge.

```bash
bun install
bun run cli -- up
```

This starts the loopback daemon at `127.0.0.1:4321`, creates a default guest profile and MCP client if missing, and prints the Guest Console link along with Streamable HTTP and stdio MCP config.

Check local setup, blocked companion origins, cloud config, or optional relay status:

```bash
bun run cli -- doctor --json
bun run cli -- blocked --json
bun run cli -- cloud status --json
bun run cli -- relay status --json
```

When using the compiled binary (`dist/hanson.exe`) or `hanson` on PATH, run `hanson up`, `hanson doctor --json`, `hanson blocked`, `hanson cloud status`, and `hanson relay status`.

Guest mode is the default and makes zero outbound network calls. Optional Supabase and Cloudflare Workers relay settings live in [.env.example](.env.example).

## Links

- [Public site](https://hansonhub.pages.dev)
- [User guide](guides/README.md)
- [Developer docs](docs/README.md)

MIT License: [LICENSE](LICENSE).
