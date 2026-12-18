# HansOnHub developer documentation

- [Product principles](PRINCIPLES.md) *(do not modify during automated passes unless explicitly requested by the user)*
- [Product requirements](PRD.md)
- [Architecture](architecture.md)
- [Delivery checklist](checklist.md)
- [Project review and open gaps](review.md)
- [Linting and tests](lint.md)
- [Shared Control Portal source (`portal/`)](../portal/package.json)
- [Cloudflare relay worker](../relay/wrangler.toml)
- [Relay deploy workflow](../.github/workflows/deploy-relay.yml)
- [Cross-OS CI workflow](../.github/workflows/ci.yml)
- [Tag-triggered cross-OS release workflow](../.github/workflows/release.yml)
- [Agent skill (`skills/hansonhub/SKILL.md`)](../skills/hansonhub/SKILL.md)
- [User guide](../guides/README.md)

The hosted website (`https://hansonhub.dev`), hosted Control Portal (`/portal/`, `/signin`, `/console`, `/oauth`), billing/telemetry Pages Functions, and Supabase control-plane migrations (`0001` through `0012`) live in private `kxnghans/hansonhub-cloud`.
