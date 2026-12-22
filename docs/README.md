# HansOnHub developer documentation

Internal design, architecture, security, and release docs for contributors. End-user setup and client guides live in [guides/](../guides/README.md).

## Core docs

- [Product principles](PRINCIPLES.md) *(source of truth; do not modify during automated passes unless explicitly requested)*
- [Product requirements](PRD.md)
- [Architecture](architecture.md)
- [Delivery checklist](checklist.md)
- [Project review and open gaps](review.md)
- [Linting and tests](lint.md)

## Vaults, recovery, and releases

- [Extensible local vault bridge](vault-bridge.md)
- [Custom vault provider contract](custom-vault-provider.md)
- [Vault setup custody](vault-setup-custody.md)
- [Remembered vault accounts](remembered-vault-accounts.md)
- [MCP recovery guidance](mcp-recovery-guidance.md)
- [Launch and release handoff](launch-release-handoff.md)

## Code and workflows

- [Shared Control Portal source (`portal/`)](../portal/package.json)
- [Cloudflare Relay Worker (`relay/`)](../relay/wrangler.toml)
- [Agent skill (`skills/hansonhub/SKILL.md`)](../skills/hansonhub/SKILL.md)
- [Cross-OS CI workflow](../.github/workflows/ci.yml)
- [Tag-triggered release workflow](../.github/workflows/release.yml)
- [Relay deploy workflow](../.github/workflows/deploy-relay.yml)

The hosted website (`https://hansonhub.dev`, Astro 5 SSG on Cloudflare Workers Static Assets), hosted Control Portal (`/portal/`, `/portal/oauth`, `/portal/pair`), billing and telemetry handlers, and Supabase control-plane migrations (`0001` through `0024`) live in private `kxnghans/hansonhub-cloud`.
