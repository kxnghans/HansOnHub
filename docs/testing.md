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
bunx tsc -p apps/tray/tsconfig.json --noEmit
bun run test:unit
bun scripts/browser-retention.mjs
```

- `bun run lint` enforces [eslint.config.mjs](../eslint.config.mjs) (no `any`, `import type`, UI token rules, telemetry guardrails).
- The four `tsc --noEmit` commands typecheck the root daemon/CLI, Control Portal (`portal/`), Relay (`relay/`), and desktop tray (`apps/tray/`).
- `bun run test:unit` runs all unit tests under `tests/unit/`.
- `bun scripts/browser-retention.mjs` verifies Playwright driver RSS stays bounded after warmup.

### Layer 2: Real-Chromium Local E2E

```bash
bun run test:e2e
bun run smoke:hosted -- --mode local
```

- `bun run test:e2e` runs the full local daemon, MCP SDK, policy/SSRF isolation, Relay contract, and live Portal Watch/Control/Vault/Wallet E2E suites in real Chromium.
- `tests/e2e/watch-control-vault-live.test.ts` exercises the full operator & agent loop in real Chromium against HTTPS origins: Take Over Vault listing, typo-tolerant fuzzy search, E2EE password reveal, one-tap login + TOTP 2FA autofill, custom local CLI vault creation via `hansonhub vault bind` & `hansonhub vault status --json`, `sign_in`, `insert_secret`, `propose_vault_plugin`, custom local payment bridge discovery + 1-tap Portal `Fill card` blind fill (verifying zero PAN/CVV leakage and zero auto-submit), plus live desktop Control hover/drag/right-click/typing and Watch hand-back. Set `HH_TEST_CAPTURES=<dir>` to emit visual evidence PNGs during the run.
- `bun run smoke:hosted -- --mode local` (or `--self-test`) boots an isolated local daemon with Strict Mode, connects a real `@modelcontextprotocol/sdk` Streamable HTTP client, verifies `list_profiles`, `navigate`, `read_page`, `session_status`, unauthorized origin denial (0 hits), and SSRF metadata blocking, then opens the built Portal UI at `1280x800` desktop and `390x844` dark mobile and asserts Watch Live canvas repaints with zero console or page errors.

## Real-Behavior Verification Standard

Follow [Principle 12](PRINCIPLES.md#12-verify-through-real-user-and-agent-behavior) when adding or reviewing tests:

- **Avoid mock-only "green theater":** Do not mock CDP input dispatch, real Chromium layout, CSS rendering, or CLI vault subprocesses when verifying an interactive feature. Real bugs (e.g., CDP drag `button` flags, custom CLI TOTP dispatch gaps, duplicate Portal vault rows, or CSS specificity overrides) only surface when the real stack executes end to end.
- **Keep unit tests focused on invariants:** Put pure parsers, permission-matrix contracts (`tests/unit/permissions-contract-audit.test.ts`), E2EE crypto/JWE, backoff curves, and wire-protocol state machines in `tests/unit/`.
- **Prove visual & streaming craft with measurements:** For Portal UI, notification, or Watch/Control changes, inspect real-Chromium screenshots across desktop and mobile viewports (and confirm zero console errors, page errors, and CSP violations). For streaming or transport changes, record actual frame rate (FPS), frame payload size, idle probe count, and daemon CPU/RSS before sign-off.
- **Graduate manual discoveries into `tests/e2e/`:** Whenever live exploratory testing uncovers a real defect, add the failing reproduction to `tests/e2e/` so it stays fixed permanently.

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
