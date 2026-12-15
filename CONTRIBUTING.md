# Contributing to WalkLoom

Thank you for your interest in contributing to WalkLoom!

## Prerequisites

- Node.js `>= 18` (22 recommended)
- pnpm `9.x` (`corepack enable`)

## Local Setup

```bash
pnpm install
pnpm build
pnpm test
```

## Useful Commands

- `pnpm typecheck` — TypeScript check across all packages
- `pnpm lint` — ESLint across `packages/` and `apps/`
- `pnpm format:check` — Prettier formatting check
- `pnpm size` — Bundle size budget verification (`.size-limit.json`)
- `pnpm treeshake` — Tree-shaking export verification
- `pnpm test:e2e` — Playwright end-to-end suite in `apps/playground`

## Pull Requests

1. Create a branch from `main`.
2. Add or update unit/E2E tests for your change.
3. Run `pnpm build && pnpm typecheck && pnpm lint && pnpm test`.
4. Add a changeset (`pnpm changeset`) if your PR changes public SDK behavior or APIs.
