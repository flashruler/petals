# Task 2 Baseline

Ran against the untouched production code before adding the theme reproduction.

## Environment

- `pnpm install` completed successfully with pnpm 10.28.0; the lockfile was up to date.
- pnpm reported ignored build scripts for `better-sqlite3@13.0.3` and `esbuild@0.28.2`. This was an install warning, not a failed check.

## Checks

| Command | Result |
| --- | --- |
| `pnpm --filter @petals/web typecheck` | Passed (exit 0). |
| `pnpm --filter @petals/web lint` | Passed (exit 0). |
| `pnpm --filter @petals/web test` | Passed (exit 0): 2 test files, 28 tests. |

Pre-existing check failures: none.
