# HansOnHub linting and tests

From the repository root:

- `bun run lint` runs ESLint ([eslint.config.mjs](../eslint.config.mjs)) across `src/`, `site/`, `scripts/`, `bin/`, `relay/`, and `tests/`.
- `bun scripts/check-css-tokens.mjs` ([check-css-tokens.mjs](../scripts/check-css-tokens.mjs)) audits every CSS file under `site/` and fails if any raw hex, `rgb()`/`rgba()`, or `hsl()`/`hsla()` color literal appears outside [site/css/tokens.css](../site/css/tokens.css).
- `bun run typecheck` runs strict `tsc --noEmit` on the root TypeScript project.
- `bunx tsc -p relay/tsconfig.json --noEmit` typechecks the Cloudflare Workers relay package.
- `bun run test:unit` runs unit tests.
- `bun test` runs the full unit and real-Chromium E2E suite.
- `bun run build:site-3d` rebuilds the lazy-loaded Three.js portal bundle (`site/js/vendor/vault-3d.js`).
- `bun run build:exe` compiles the standalone Windows executable to `dist/hansonhub.exe`.
- `npm pack --dry-run` inspects the npm tarball manifest before publishing.
- `bunx wrangler deploy --dry-run --outdir .wrangler/dry-run` (from `relay/`) verifies the Cloudflare Workers relay bundle and Durable Object bindings before deployment.

## Project rules

- Avoid `any`; use inferred types, narrow `unknown`, and validate external boundaries with Zod.
- Fix type and unused-variable errors directly instead of adding inline `eslint-disable` comments.
- Use `import type` for type-only imports.
- Limit ESLint auto-fixes to files changed for the task.
- Keep UI color and asset values centralized: [eslint.config.mjs](../eslint.config.mjs) enforces `no-restricted-syntax` across `site/js/**`, `src/site-3d/**`, and `src/dashboard/**` to ban raw hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, named color literals, and hardcoded remote image/icon URLs. Reference semantic tokens in [site/css/tokens.css](../site/css/tokens.css) (or the exempted `tokens*`, `theme*`, `icons*`, and `assets*` modules; `site/js/vendor/**` is ignored).
- Run `bun scripts/check-css-tokens.mjs` after any CSS edit under `site/` so raw color values never leak outside `tokens.css`.
- Keep secrets, tokens, cookies, and page payloads out of logs, diagnostics, audits, and outbound sync payloads. See [data and permissions](architecture.md#data-and-permissions).
