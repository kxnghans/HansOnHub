# HansOnHub linting and tests

From the repository root:

- `bun run lint` runs ESLint ([eslint.config.mjs](../eslint.config.mjs)) across `src/`, `site/`, and `tests/`.
- `bun run typecheck` runs strict `tsc --noEmit` on the root TypeScript project.
- `bunx tsc -p relay/tsconfig.json --noEmit` typechecks the Cloudflare Workers relay package.
- `bun run test:unit` runs unit tests.
- `bun test` runs the full unit and real-Chromium E2E suite.
- `bun run build:exe` compiles the standalone Windows executable to `dist/hansonhub.exe`.
- `npm pack --dry-run` inspects the npm tarball manifest before publishing.

## Project rules

- Avoid `any`; use inferred types, narrow `unknown`, and validate external boundaries with Zod.
- Fix type and unused-variable errors directly instead of adding inline `eslint-disable` comments.
- Use `import type` for type-only imports.
- Limit ESLint auto-fixes to files changed for the task.
- Keep secrets, tokens, cookies, and page payloads out of logs, diagnostics, audits, and outbound sync payloads. See [data and permissions](architecture.md#data-and-permissions).
