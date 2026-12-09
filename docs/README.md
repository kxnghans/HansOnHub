# Developer documentation

HansOnHub implements the Phase 1 local TypeScript/Bun CLI, loopback daemon, MCP server, and offline Guest Dashboard (verified on Windows), along with the opt-in Phase 2 Supabase control-plane schema and sanitized sync adapter (`hanson cloud status`). Guest Mode remains offline by default. Start with the [delivery checklist](checklist.md) for verified milestones and remaining tasks.

- [Product requirements](PRD.md) describes target users, workflows, and product scope.
- [Architecture](architecture.md) maps the local node runtime, the opt-in Supabase control-plane boundary, and planned remote services.
- [Delivery checklist](checklist.md) tracks completed milestones and remaining work by phase.
- [Open questions](review.md) records verified findings and assumptions that still need evidence.
- [Linting and type-checking](lint.md) covers local code quality checks (`bun run lint`, `bun run typecheck`, `bun test`).
- [Public website source](../site/index.html) is deployed to Cloudflare Pages at `https://hansonhub.pages.dev` with strict CSP headers in [site/_headers](../site/_headers).

For operator setup and release status, see the [user guide](../guides/README.md).
