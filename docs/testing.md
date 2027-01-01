# HansOnHub Testing & Verification Guide

HansOnHub verifies changes across three layers: fast offline checks, real-Chromium local E2E, and a mandatory pre-launch live hosted smoke gate.

## Why Pre-Commit Stays Fast

Husky pre-commit runs only offline static checks (lint and typecheck) so local commits finish quickly without network access, live credentials, or browser startup. End-to-end and live hosted checks run in CI, via `bun run smoke:hosted`, through [hosted-smoke.yml](../.github/workflows/hosted-smoke.yml), and during pre-launch agentic verification.

## Verification Pyramid

### Layer 1: Static & Unit

Run from the repository root:

```bash
bun run lint
bun run typecheck
bunx tsc -p portal/tsconfig.json --noEmit
bunx tsc -p relay/tsconfig.json --noEmit
bun run test:unit
bun scripts/browser-retention.mjs
```

- `bun run lint` enforces ESLint rules from [eslint.config.mjs](../eslint.config.mjs) (no `any`, `import type`, UI token rules, telemetry guardrails).
- The three `tsc --noEmit` commands typecheck the root daemon/CLI, the shared Control Portal UI (`portal/`), and the Cloudflare Workers Relay (`relay/`).
- `bun run test:unit` runs all fast unit tests under `tests/unit/`.
- `bun scripts/browser-retention.mjs` verifies Playwright driver RSS does not grow excessively across repeated captures after warmup.

### Layer 2: Real-Chromium Local E2E

```bash
bun run test:e2e
bun run smoke:hosted -- --mode local
```

- `bun run test:e2e` runs the full local daemon, MCP SDK, policy/SSRF isolation, Relay contract, and live Portal Watch/Control E2E suite in real Chromium.
- `bun run smoke:hosted -- --mode local` (or `--self-test`) boots an isolated local daemon with Strict Mode, connects a real `@modelcontextprotocol/sdk` Streamable HTTP client, verifies `list_profiles`, `navigate`, `read_page`, `session_status`, unauthorized origin denial (0 hits), and SSRF metadata blocking, then opens the built Portal UI at `1280x800` desktop and `390x844` dark mobile and asserts Watch Live canvas repaints with zero console or page errors.

### Layer 3: Pre-Launch Live Hosted Smoke Gate

Run before cutting a beta/stable launch or after deploying Relay/Portal updates:

```bash
HANSONHUB_SMOKE_PORTAL_URL="https://beta.hansonhub.dev/portal/" \
HANSONHUB_SMOKE_RELAY_URL="https://beta-relay.hansonhub.dev" \
HANSONHUB_SMOKE_MCP_URL="https://beta-relay.hansonhub.dev/mcp" \
HANSONHUB_SMOKE_MCP_TOKEN="<test-client-bearer-token>" \
bun run smoke:hosted -- --mode hosted --json
```

Optional flags and environment variables for [smoke-hosted-portal.ts](../scripts/smoke-hosted-portal.ts):

- `--portal-url` / `HANSONHUB_SMOKE_PORTAL_URL`: Live Portal URL (HTTPS required outside loopback).
- `--relay-url` / `HANSONHUB_SMOKE_RELAY_URL`: Live Relay origin (checks `GET /health`).
- `--mcp-url` / `HANSONHUB_SMOKE_MCP_URL`: Live Streamable HTTP MCP endpoint.
- `--mcp-token` / `HANSONHUB_SMOKE_MCP_TOKEN`: Bearer token for a revocable test client (redacted from all logs and error output).
- `--storage-state` / `HANSONHUB_SMOKE_PORTAL_STORAGE_STATE`: Optional Playwright storageState JSON for authenticated Portal workspace verification.
- `--read-url`: Optional safe public URL to run `navigate` and `read_page` when a profile is running.
- `--screenshot-dir`: Optional directory for failure screenshots.
- `--json`: Emits a machine-readable JSON report and exits non-zero on failure.

In GitHub Actions, [hosted-smoke.yml](../.github/workflows/hosted-smoke.yml) supports both `workflow_dispatch` (`beta` or `production`) and `workflow_call` for post-deploy pipelines. It always runs `--mode local` and runs `--mode hosted` when `HANSONHUB_SMOKE_MCP_URL` and `HANSONHUB_SMOKE_MCP_TOKEN` secrets are configured.

#### Agentic Pre-Launch Checklist

Before promoting a release, complete these live checks against the target environment:

1. Live Supabase Portal sign-in (new and returning session) renders Workspace, Devices, Notifications, and Active Sessions without console errors or overflow.
2. Relay `/health` responds `200 OK` and real host nodes (Mac Studio and/or Windows) appear online after pairing.
3. An external MCP client (Claude Code, Cursor, Codex, T3 Code, or Executor) executes `list_profiles`, `navigate`, and `read_page` against an allowed test site and is blocked after revocation.
4. Watch → Control handoff works end-to-end in the Portal and cleanly releases control back to the agent.
5. Vault-backed sign-in succeeds without leaking credentials into logs, MCP responses, or Portal metadata.
6. Physical iPhone and iPad Safari verification confirms viewport fit, touch targets, rotation, and live Watch/Control ergonomics.

See [lint.md](lint.md) for rule conventions and [launch-release-handoff.md](launch-release-handoff.md) for release steps.
