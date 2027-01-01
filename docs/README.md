# HansOnHub developer documentation

Internal design, architecture, security, and release docs for contributors. End-user setup and client guides live in [guides/](../guides/README.md).

## Core docs

- [Product principles](PRINCIPLES.md) *(source of truth; edit only when requested)*
- [Product requirements](PRD.md)
- [Architecture](architecture.md)
- [Delivery checklist](checklist.md)
- [Project review and open gaps](review.md)
- [Linting](lint.md) and [testing](testing.md)

## Vaults, recovery, and releases

- [Local vault bridge](vault-bridge.md)
- [MCP recovery guidance](mcp-recovery-guidance.md)
- [Launch and release handoff](launch-release-handoff.md)

## Code and workflows

- [Control Portal (`portal/`)](../portal/package.json) · [Relay Worker (`relay/`)](../relay/wrangler.toml)
- [Desktop tray (`apps/tray/`)](../apps/tray/README.md) · [Cloud VM blueprint (`deploy/cloud-vm/`)](../deploy/cloud-vm/README.md)
- [Agent skill (`skills/hansonhub/SKILL.md`)](../skills/hansonhub/SKILL.md)
- [CI](../.github/workflows/ci.yml) · [Hosted smoke](../.github/workflows/hosted-smoke.yml) · [Release](../.github/workflows/release.yml) · [Relay deploy](../.github/workflows/deploy-relay.yml)

The hosted website (`https://hansonhub.dev`, Astro 5 SSG on Cloudflare Workers Static Assets), hosted Control Portal (`/portal/`, `/portal/oauth`, `/portal/pair`), billing and telemetry handlers, and Supabase control-plane migrations live in private `kxnghans/hansonhub-cloud`.
