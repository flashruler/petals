# Baseline and reproduction

## Baseline checks

The first attempts were made before installing workspace dependencies. These were environment setup failures; each command stopped because the corresponding executable was unavailable while `node_modules` was missing:

- `pnpm typecheck` — failed in `packages/contracts` with `sh: tsc: command not found` / `spawn ENOENT`.
- `pnpm lint` — failed in `packages/contracts` with `sh: oxlint: command not found` / `spawn ENOENT`.
- `pnpm test` — failed in `packages/contracts` with `sh: vitest: command not found` / `spawn ENOENT`.

After `pnpm install --frozen-lockfile`, all baseline checks passed on the unchanged source tree:

- `pnpm typecheck` — passed for contracts, engine, server, and web.
- `pnpm lint` — passed for contracts, engine, server, web, and e2e.
- `pnpm test` — passed: contracts 14/14, engine 44/44, web 29/29, server 69 passed and 1 skipped, e2e 1/1. No baseline code failures.

## Reproduction

Added a `RunView` test using the existing successful ship fixture, with its latest `ship.task_progress` event changed to exhausted Task 6 at pass 3. It asserts an **Add passes** button inside Task 6's row. On the pre-implementation UI, this test fails because that button is absent.

`pnpm --filter ./apps/web test -- RunView` — 1 failed, 29 passed. The new test failed with `Unable to find an accessible element with the role "button" and name "Add passes"`; the rendered Task 6 row showed `pass 3 of 3` and `exhausted`. The run projection and test setup succeeded.
