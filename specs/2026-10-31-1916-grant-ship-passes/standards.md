# Standards for Grant Ship Passes

## Mandatory Repository Instructions

No `CLAUDE.md`, `AGENTS.md`, or `agent-os/` exists in this repository. No mandatory instructions apply.

## Confirmed Standards and Conventions

### `package.json` and workspace `package.json` files

- Root: `pnpm typecheck`, `pnpm lint` (`oxlint` per package plus `e2e`), and `pnpm test` (vitest per package plus `e2e/vitest.config.mjs`).
- `apps/web`: `tsc --noEmit`, `oxlint src test vite.config.ts`, `vitest run`.
- `apps/server`: `tsc --noEmit`, `oxlint src`, `vitest run`.
- `packages/engine` and `packages/contracts`: `tsc --noEmit`, `oxlint src test`, `vitest run`.
- Do not add dependencies.

### `packages/contracts/src/index.ts` (established pattern)

- All wire and event shapes are zod schemas here, shared by server, engine and web. Run events extend `runEventBaseSchema` inside the `runEventSchema` discriminated union.

### `packages/engine/src/index.ts` and `project.ts` (established pattern)

- State is derived only from appended events through the pure `project()`; never mutate state elsewhere.
- Side effects to T3 go through idempotency keys (`key(runId, stageId, actionId, suffix)`) and `sendDelivery` so restarts reconcile instead of resending.
- Validation that races with other writers goes in the `append(runId, event, guard)` callback (see `approve`).

### `apps/server/src/app.ts` (established pattern)

- Hono routes call `ensureActive` around awaits, parse bodies with `parseBody(..., schema.strict())`, map engine errors to `ApiError` statuses, and return the projected `{ run }`.

### `apps/web` (established pattern)

- One CSS Module, `apps/web/src/ui/App.module.css`; reuse `.secondaryButton` and the task row grid.
- API calls go through `request(path, schema, init)` in `apps/web/src/api.ts`.
- Tests use `@testing-library/react` with vitest, and stub network calls in the test.

### `README.md` — Fake runtime

- Fake-runtime variants are opt-in `PETALS_FAKE_*` env flags documented in this section.
