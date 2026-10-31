# Baseline checks

## Pristine baseline

The reviewer ran these commands with dependencies available in a temporary pristine checkout of `44efe0958db1120db929a5c0cf25ab9b4abaf7b0`, before the reproduction test was added. All passed; there were no pre-existing failures:

| Command          | Result  |
| ---------------- | ------- |
| `pnpm typecheck` | Passed. |
| `pnpm lint`      | Passed. |
| `pnpm test`      | Passed. |

## Initial worker environment

The first baseline attempt in this worktree could not reach source checks because workspace dependencies were missing:

| Command          | Result                                                                        |
| ---------------- | ----------------------------------------------------------------------------- |
| `pnpm typecheck` | Stopped before typechecking: `tsc: command not found` in `@petals/contracts`. |
| `pnpm lint`      | Stopped before linting: `oxlint: command not found` in `@petals/contracts`.   |
| `pnpm test`      | Stopped before tests: `vitest: command not found` in `@petals/contracts`.     |

These were environment setup failures, not baseline source failures.

## Reproduction verification

The reviewer reports that the active tree's `pnpm typecheck` and `pnpm lint` pass. The remaining 41 engine tests and the direct server, web, and e2e suites pass. The overall test run stops at the new expected reproduction failure: `launchRun` receives `modelSelection: undefined` when no model is chosen.

## Runtime check 1

The Opus verifier confirmed that an original no-model launch used Codex `gpt-6.1-sol` through the T3 API. The screenshot at `/tmp/petals-verify1/shots/t3-thread-model.png` shows a rendered API response, not the T3 UI. The disposable run was stopped, its thread archived, and the verifier servers stopped.
