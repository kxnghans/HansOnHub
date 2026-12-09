# Linting and type-checking standards

Run verification commands directly from the repository root:

- `bun run lint` runs ESLint (`eslint.config.mjs`) across `src/` (including `src/dashboard/`) and `tests/`.
- `bun run typecheck` runs `tsc --noEmit` with strict mode enabled.
- `bun run test:unit` runs unit tests; `bun test` runs the full unit and E2E suite.

## Rules to preserve

- Do not introduce `any` (`@typescript-eslint/no-explicit-any` is an error). Prefer inferred types, `unknown` with narrowing, or Zod schemas at external boundaries.
- Do not add inline `eslint-disable` comments to silence type or unused-variable failures. Fix the underlying code instead.
- Use `import type` for type-only imports (`verbatimModuleSyntax` and `consistent-type-imports` are enabled).
- Avoid broad auto-fix passes (`eslint --fix`) across unrelated files; make surgical edits to changed files only.
- Keep secrets, bearer tokens, cookies, and page payloads out of logs, diagnostics, audit entries, and outbound cloud sync payloads.
