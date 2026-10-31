# Source Map — Review Documents

## Source root and current boundary

- Application source root and feature worktree:
  `/Users/jaybuens/.t3/worktrees/petals/feat-petals-57ee4357`.
- Current branch: `feat/petals-57ee4357`, integrated SHA
  `eae8d1a26fc386c9c8555113cf283c150c4ffa89`.
- Integration was `git merge --ff-only main` from the feature worktree. The
  feature start commit `06731cb86c754a52532d9deea5eef4cdb6ab9e04` was an
  ancestor of `main`, which remained at the verified SHA. The merge changed
  only the local feature branch. No untracked spec path conflicted; all six
  saved spec documents remain present.
- No `AGENTS.md` or `CLAUDE.md` was found under the application root or its
  parents. Workspace conventions are in the README and package manifests.
- The exact spec output and original missing-document runtime behavior are
  verified and recorded in `baseline.md`. Task 2's evidence remains the
  baseline for the Task 3 capture changes recorded below.

## Run, stage, and document origin

1. `packages/engine/src/pipelines/flow.ts` declares Petals pipeline `flow`,
   stage `spec`, action `spec-turn` (`Prepare spec`), then approval actions
   `approve-outline` and `approve-spec`.
2. The `spec-turn` prompt asks the agent to follow
   `~/.claude_work/skills/spec/SKILL.md`. Opus verified that the external
   skill writes no files and that the full draft is in the final assistant
   message of `spec-turn` turn 2, returned as `replyText`.
3. `apps/server/src/t3/index.ts` waits on the exact T3 `runId`, reads all
   assistant messages for that run (including text continuations), and
   returns the final assistant text as `replyText`.
4. `packages/engine/src/index.ts` calls `parsePetalsBlock(replyText)` and
   persists only the parsed verdict in `action.needs_input` or
   `action.succeeded`. The entire response is currently discarded. The
   app-level run and stage/action IDs are available at capture time. T3's
   `runId`/`messageId` receipt is encoded in existing `action.started`
   idempotency metadata; it is not a separate receipt event.
5. `apps/server/src/runtime/fake.ts` emits a summary/question only, so fake
   runs do not reproduce the real output. Capture should use the exact
   assistant reply already held as `replyText`; do not fetch a path from
   agent output.
6. Runtime check 1 used a rewound temporary copy of the real database,
   Petals run `run57ee4357` at event sequence 20, and temporary ports
   4199/5199 (stopped after the check). The screenshot at
   `/tmp/petals-repro-check1/check1-spec-approval.png` shows the approval
   summary and controls without the full proposed spec or a document tab.
   The production database and services were not touched.
7. The report covered one observed `spec-turn` turn 2. It confirms output
   origin and the original missing-document symptom; it does not exercise a
   revised spec. The verifier and reviewer thread reads were unavailable
   (`thread_not_found`), so the run metadata above is from the task-provided
   report and the screenshot was inspected directly.

## Task ownership map

Files below are exact observed application paths. The same core contract,
engine, and server test files are revisited sequentially where responsibilities
cross tasks; do not run those tasks concurrently. If implementation requires
a new file or migration, add its exact path and owner here before editing it.

### Task 3 — Capture and storage

- Storage decision: keep snapshots in the existing ordered `run_events`
  event log as `review.document.captured` events; no new table or migration
  is needed. Each event contains a stable document ID, T3 run/message receipt
  identity, stage/action IDs, title, per-action revision, and complete
  Markdown. A `review.document.rejected` event records output that exceeds
  the explicit 256 KiB UTF-8 content limit without failing its otherwise
  valid verdict. Verdict-only replies add no document event. The complete
  assistant reply is parsed as Markdown around the top-level Petals block;
  other fenced code blocks are retained.

- `apps/server/src/t3/index.ts` — exact T3 reply retrieval; only change if
  confirmed capture needs an adapter-level output change.
- `packages/engine/src/index.ts` — connect verified complete content to the
  run/stage capture path and preserve retry/deduplication behavior.
- `packages/contracts/src/index.ts` — additive captured-document/run-event
  validation shape if the existing event log is used.
- `apps/server/src/db/schema.ts`
- `apps/server/src/db/store.ts`
- `apps/server/drizzle/0000_init.sql` — current single schema migration;
  database migration strategy beyond schema version 1 is not yet present.
- Tests: `apps/server/src/t3/index.test.ts`,
  `packages/engine/test/engine.test.ts`,
  `packages/contracts/test/contracts.test.ts`, and
  `apps/server/src/server.test.ts` for durable SQLite/restart behavior.
- `apps/server/src/runtime/fake.ts` — only if the fake runtime needs a
  complete-document result fixture for automated coverage.

### Task 4 — Document API and approval revision binding

- `apps/server/src/app.ts` — run/document API and approval route.
- `apps/server/src/server.ts` — composition only if a new store/runtime
  capability must be wired.
- `packages/contracts/src/index.ts` — document response and reviewed-revision
  request/response contracts; this is a sequential follow-up to Task 3's
  document shape.
- `packages/engine/src/index.ts` — approval revision validation if it must be
  atomic with accepting the decision; this is a sequential follow-up to
  Task 3's capture path.
- `apps/web/src/api.ts` — client request and response parsing.
- Tests: `apps/server/src/server.test.ts`,
  `apps/web/test/api.test.ts`, and `packages/contracts/test/contracts.test.ts`.

### Task 5 — Run UI and safe Markdown rendering

- `apps/web/src/ui/RunView.tsx` — run details, approval controls, document
  selection, safe Markdown rendering, and loading/error/empty states.
- `apps/web/src/ui/App.module.css` — side-tab layout, responsive layout, and
  document scrolling.
- Tests: `apps/web/test/RunView.test.tsx`.
- No Markdown renderer is installed or declared. Use `react-markdown` with
  `remark-gfm` for complete CommonMark/GFM rendering, with raw HTML disabled
  and the renderer's safe URL transform. Keep the rendering function in
  `RunView.tsx`; no separate helper or test file is needed.
- Dependency ownership: `apps/web/package.json` and `pnpm-lock.yaml`.

### Task 6 — End-to-end integration and fixtures

- `e2e/server.test.mjs` — extend the existing full-workflow E2E scenario to
  cover the outline and spec documents, requested spec revisions, current and
  stale approvals, an isolated SQLite server restart, and a summary-only
  legacy stage through the HTTP API.
- `apps/server/src/runtime/fake.ts` — shared with Task 3 only for test
  response fixtures; Task 3 owns capture-related fixture changes, and Task 6
  owns the opt-in (`PETALS_FAKE_REVIEW_DOCUMENTS=1`) deterministic
  full-workflow Markdown replies used by E2E and the Opus runtime walkthrough.
  Default fake behavior remains summary-only for existing callers. Study
  remains summary-only in the document workflow. The revised spec has a long
  Markdown body, a GFM table, a script-tag string, and a JavaScript URL
  example for the browser safety check. No new fixture file is needed.
- `specs/2026-10-31-0127-review-documents/verification.md` — runtime and
  final automated verification record, as assigned in the approved plan.

## Validation commands

Run from `/Users/jaybuens/.t3/worktrees/petals/feat-petals-57ee4357`:

| Task | Focused commands |
| --- | --- |
| 3 | `pnpm --filter @petals/server test`; `pnpm --filter @petals/engine test`; `pnpm --filter @petals/contracts test`; `pnpm --filter @petals/server typecheck`; `pnpm --filter @petals/engine typecheck`; `pnpm --filter @petals/contracts typecheck`; `pnpm --filter @petals/server lint`; `pnpm --filter @petals/engine lint`; `pnpm --filter @petals/contracts lint` |
| 4 | Tests: `pnpm --filter @petals/server test`; `pnpm --filter @petals/web test`; `pnpm --filter @petals/contracts test`. Type checks: `pnpm --filter @petals/server typecheck`; `pnpm --filter @petals/web typecheck`; `pnpm --filter @petals/contracts typecheck`. Lint: `pnpm --filter @petals/server lint`; `pnpm --filter @petals/web lint`; `pnpm --filter @petals/contracts lint` |
| 5 | `pnpm --filter @petals/web test`; `pnpm --filter @petals/web typecheck`; `pnpm --filter @petals/web lint`; `pnpm --filter @petals/web build` |
| 6 and final baseline comparison | `pnpm test`; `pnpm typecheck`; `pnpm lint`; `pnpm --filter @petals/web build` |

These commands exist in the package manifests. They were run successfully
from this integrated feature worktree after `pnpm install --frozen-lockfile`
using Node `v22.23.2` and pnpm `10.28.0`. The commit is identical to the
previously checked main worktree SHA, so the earlier passing baseline applies
to the same source; rerunning here also confirms the feature worktree and the
project's minimum supported Node major. The root `pnpm test` includes all
workspace unit tests and the HTTP E2E test. One live T3 adapter test is
skipped unless `PETALS_LIVE_T3` is set. See `baseline.md` for counts and the
frozen-install warning.

## Launch procedure and runtime prerequisites

- Fake UI/server launch: `PETALS_RUNTIME=fake pnpm dev`; UI at
  `http://localhost:5173`, API at `127.0.0.1:4000`. Set
  `PETALS_FAKE_REVIEW_DOCUMENTS=1` to make the fake runtime return
  deterministic full Markdown outline/spec/revised-spec replies for the
  isolated review walkthrough. Default fake mode stays summary-only. Seed a
  run by POSTing a manual issue to `/api/issues`; Study remains summary-only.
- Live T3 launch: `pnpm dev`; requires T3 Code running and completion of the
  Petals T3 sign-in flow. Use a disposable committed project registered with
  T3, as described in the source README.
- The initial default-port launch attempt found 4000 and 5173 occupied and
  exited with `EADDRINUSE`; existing listeners were not terminated. The Opus
  runtime check later used temporary ports 4199/5199 and stopped those
  services.
- Runtime reproduction check 1 is complete: the shared-browser screenshot
  confirms the complete proposed Markdown is not readable beside approval
  controls. The screenshot path and one-turn limitation are recorded above.

The exact successful isolated launch commands and Vite proxy configuration
are recorded in baseline.md, section “Reproduction launch details”. The UI
used port 5199 and proxied /api to the temporary API on port 4199.

For the Task 6 fake workflow, use those same temporary ports and the
Task 6-specific `verification.md` steps: point `PETALS_DB` at a new temporary
SQLite path, seed a manual issue through the fake API, then review the
outline, spec, and revised spec in the UI. The custom Vite config must proxy
`/api` to `127.0.0.1:4199`; do not use the tracked config's default API proxy
or the real Petals database.

## Final review remediation ownership

- Task 3 pass 3 additionally owns packages/engine/src/pipelines/flow.ts
  for requiring complete revised proposals in the spec prompt.
- Task 5 pass 3 owns its existing RunView/styles/tests for blocked links,
  images, stale-review instructions and replay request coalescing.
- Task 6 pass 2 owns its existing fake fixture/E2E/verification files for
  oversized rejected-document runtime setup. These tasks do not edit this
  shared source map concurrently.
