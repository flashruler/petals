# Grant Ship Passes — Implementation Plan

## Objective

When a ship task ends **Exhausted**, the user can grant it more implementation passes from the Petals Ship plan card instead of doing it by hand in T3. The exhausted row shows a number input (1–10, default 1) and an **Add passes** button. Clicking it re-opens the finished Ship stage. Petals then sends the T3 thread a resume message granting Task N those passes, and shows the new budget (`pass P of M`) and live progress.

## Scope

### In scope

- The task progress contract carries a per-task `budget` (default 3) instead of a fixed maximum of 3.
- The progress parser reads `Task N · pass P of M · status` for any M.
- A `ship.passes_granted` run event re-opens a succeeded run's Ship stage.
- `engine.grantPasses(runId, task, passes)` re-runs the ship relay in a new round with a resume prompt.
- `POST /api/runs/:id/tasks/:task/passes` with body `{ "passes": 1..10 }`.
- Exhausted rows in the Ship plan card get the input and Add passes button; every row shows `pass P of {budget}`.
- The `three-pass-orchestrator` skill accepts a user-granted per-task budget.
- The fake runtime can show an exhausted task so the UI can be checked without T3.

### Out of scope

- Granting passes while Ship is still running.
- Granting passes to tasks that are not exhausted.
- Petals writing `three-pass-progress.md` itself; the orchestrator owns that file.
- Granting passes to several tasks in one click.
- Changing the default budget of 3.

## Acceptance Criteria

- On a succeeded run whose latest ship progress has an exhausted task, that row shows a pass-count input and an **Add passes** button. Other rows show neither.
- Every task row shows `pass P of M`, where M is the task's budget (3 for existing data).
- Submitting the grant with K passes:
  - appends `ship.passes_granted` with `task`, `passes` and `budget` = old budget + K;
  - sets the run back to `running` and the Ship stage and action to `in_progress`;
  - re-runs the relay with ship-model configure, resume prompt and return-model restore, each under keys scoped to that round;
  - ends with `action.succeeded`, `stage.succeeded` and `run.succeeded` again.
- The resume prompt names the task, the passes granted and the new budget, and tells the orchestrator to update its progress line, resume the task with its same implementer and reviewer, run skipped dependent tasks, and redo the final reviews.
- The grant is rejected with HTTP 409 when the run is not succeeded, the task is not exhausted in the latest progress, or a grant for this run is already in progress. It returns 404 for an unknown run and 400 for `passes` outside 1–10.
- A re-opened run recovers after a server restart (`resumeAll` drives it from the round's keys without sending the resume prompt twice).
- Events stored before this change (task progress without `budget`) still parse and render as `of 3`.
- The skill allows passes up to a step's granted budget and writes `pass P of M`.

## Constraints

- No new dependencies.
- Events are append-only. Existing runs keep their current idempotency keys; only grant rounds 1+ get a `round-N` suffix.
- Grant validation runs inside the `append` guard callback, as `approve` does, so two concurrent clicks cannot both re-open the run.
- Issue and user text in prompts go through the existing `render`/`neutralizeData` path. The resume prompt contains only numbers and fixed text.
- The skill file `~/.codex/skills/three-pass-orchestrator/SKILL.md` is outside this repository and not under git. Edit it in place and keep a copy of the original as `SKILL.md.bak` next to it.

## Verification

- **Baseline checks:** `pnpm typecheck`, `pnpm lint` and `pnpm test` from the repo root. Run them in Task 2; any failures there are pre-existing.
- **Reproduction:** add a test in `apps/web/test/RunView.test.tsx`. It renders a succeeded run whose latest `ship.task_progress` has `{ task: 6, pass: 3, status: "exhausted" }` and expects a button named "Add passes" on that row. It fails on the untouched code because no such control exists.
- **Runtime checks (web):**
  1. Start with `PETALS_RUNTIME=fake PETALS_FAKE_EXHAUSTED=1 pnpm dev` and open http://localhost:5173.
  2. Submit an issue and approve both Spec gates. Expected: the run reaches Done, and the Ship plan card shows Task 8 `pass 1 of 3` Accepted and Task 9 `pass 3 of 3` **Exhausted** with a pass-count input and **Add passes** button (the original symptom: before this change there is no button).
  3. Set the input to 2 and click **Add passes**. Expected: Ship goes back to In progress, then Succeeded. Task 9 reads `pass 4 of 5` Accepted, and its button is gone.
  4. Reload the page. Expected: same final state; the Ship card shows a second Ship and Return model line for the grant round.

## Execution Protocol

- Execute this plan with `$three-pass-orchestrator` (via `/ship-plan` in Claude Code); models are chosen there, not here.
- Give each task its own maximum of three implementation-and-review passes.
- Preserve the dependency waves and file-ownership boundaries below.

## Task 1: Save Spec Documentation

Create `specs/2026-10-31-1916-grant-ship-passes/` and save the approved planning artifacts:

- `plan.md` — This implementation plan
- `shape.md` — Scope, decisions, and context
- `standards.md` — Applicable standards and repository rules
- `references.md` — Similar implementations and useful source paths

### Acceptance

- The saved files match the approved draft.

### Validation

- Confirm every required file exists and contains the approved content.

## Task 2: Baseline and Reproduce

- **Depends on:** Task 1
- **Worker ownership:** `specs/2026-10-31-1916-grant-ship-passes/baseline.md`, `apps/web/test/RunView.test.tsx`
- **Work:**
  - Run `pnpm typecheck`, `pnpm lint` and `pnpm test`, and record every failure in `baseline.md`.
  - Add the reproduction test described under Verification. Build the run from the existing fixtures in `apps/web/test/fixtures.ts`: a run with `run.succeeded` and a `ship.task_progress` event whose tasks include an exhausted Task 6.
  - Assert, within that task's row, a button with accessible name "Add passes".
  - Change no production code.
- **Acceptance:** `baseline.md` lists pre-existing failures (or "none"). The new test fails because the button is missing, not because of a setup or import error.
- **Validation:** `pnpm --filter ./apps/web test -- RunView`

## Wave 1

### Task 3: Contracts and progress parser

- **Depends on:** Task 2
- **Worker ownership:** `packages/contracts/src/index.ts`, `packages/contracts/test/contracts.test.ts`, `apps/server/src/t3/index.ts` (only `parseShipProgress`, ~line 263), `apps/server/src/t3/index.test.ts` (only the parser test, ~line 53)
- **Work:**
  - In `taskProgressSchema` (`contracts/src/index.ts:118`):
    - remove `.max(3)` from `pass`;
    - add `budget: z.number().int().positive().default(3)`.
  - Add a run event `ship.passes_granted` to `runEventSchema` next to `ship.task_progress` (~line 218). Fields: `stageId`, `actionId`, `task` (positive int), `passes` (int 1–10) and `budget` (positive int).
  - Add and export `grantPassesRequestSchema = z.object({ passes: z.number().int().min(1).max(10) })` and `grantPassesResponseSchema = z.object({ run: runSchema })`, matching how the existing approval and stop schemas are declared and exported.
  - Change the `parseShipProgress` regex to `/^Task (\d+) · pass (\d+) of (\d+) · (pending|in progress|accepted|exhausted|skipped)$/gm` and emit `budget` from the third group.
  - Update the parser test:
    - `Task 6 · pass 4 of 3` used to be dropped; replace it with a `pass 4 of 5` line that parses with `budget: 5`;
    - keep a malformed line that is still ignored;
    - existing lines expect `budget: 3`.
  - Contracts tests:
    - a progress event without `budget` parses to `budget: 3`;
    - `pass: 4, budget: 5` parses;
    - a valid `ship.passes_granted` parses;
    - `passes: 0` and `passes: 11` are rejected.
- **Acceptance:** contracts and parser tests pass, and old events without `budget` still parse.
- **Validation:** `pnpm --filter ./packages/contracts test && pnpm --filter ./apps/server test -- t3/index && pnpm typecheck`

### Task 4: Orchestrator skill budget

- **Depends on:** Task 2
- **Worker ownership:** `~/.codex/skills/three-pass-orchestrator/SKILL.md` (outside the repo; copy it first to `SKILL.md.bak` in the same folder)
- **Work:** Make the minimum wording edits so a step's budget defaults to three and the user can raise it.
  - Line 14: each step has a budget of three implementation passes by default; a user grant raises that step's budget to the stated number.
  - Line 26: do not begin a pass beyond the step's budget.
  - Line 34: the progress line format becomes `Task N · pass P of M · …`, where M is the step's budget. On resume, a step the user has granted more passes moves from `exhausted` to `in progress`, continues with its same implementer and reviewer, and any dependent steps skipped because of it become `pending`.
  - Lines 42 and 44: "fewer than three" / "third implementation pass" become "fewer than its budget" / "last pass of its budget".
  - Line 38 remediation rule: only when the step's budget still has an unused pass.
  - After a granted resume, steps 7–9 run again on the changed work.
  - Keep every other rule unchanged.
- **Acceptance:** `diff SKILL.md.bak SKILL.md` shows only these edits; no remaining text forbids passing the third pass when the budget is larger; the default stays three.
- **Validation:** `diff ~/.codex/skills/three-pass-orchestrator/SKILL.md.bak ~/.codex/skills/three-pass-orchestrator/SKILL.md` and `grep -n "fourth\|three" ~/.codex/skills/three-pass-orchestrator/SKILL.md`, reviewed by hand.

## Wave 2

### Task 5: Engine re-open and grant round

- **Depends on:** Task 3
- **Worker ownership:** `packages/engine/src/project.ts`, `packages/engine/src/index.ts`, `packages/engine/test/engine.test.ts`
- **Work:**
  - **`project.ts`:** on `ship.passes_granted`:
    - set `run.status = "running"` and `run.currentStageId = event.stageId`;
    - set the stage `status = "in_progress"` and the action `status = "in_progress"`;
    - clear `needsUserInT3`.
    - Later `action.succeeded`, `stage.succeeded` and `run.succeeded` events close it again as they do now.
  - **`index.ts`, new public method `grantPasses(runId, task, passes)` next to `approve` (~line 1743):**
    - Reject unless all of these hold:
      - `passes` is an integer 1–10;
      - the run is `succeeded` and not stopping;
      - the latest `ship.task_progress` event has this `task` with status `exhausted`.
    - The new budget is that task's `budget` + `passes`.
    - Append `ship.passes_granted` (with the ship stage and `ship-relay` action ids) and repeat the same checks inside the `append` guard callback, as `approve` does at ~line 1773. Throw a typed `GrantPassesError` (export it, like `ApprovalReviewError`) when they fail.
    - Then call `launchDrive(runId)`.
  - **`index.ts`, `runShip` (~line 1123):**
    - Let `round` = the number of `ship.passes_granted` events.
    - For `round > 0`:
      - suffix every key it builds (`ship`, `configure-ship`, `send-ship-prompt`, `configure-return`) with `:round-${round}`;
      - replace the initial "no starts yet" check with a check that the round's `ship` key has started;
      - send this resume prompt instead of `action.prompt`: `Continue the $three-pass-orchestrator run for the plan above. The user granted Task {task} {passes} more implementation passes, so its budget is now {budget}. Update its progress line to "pass P of {budget}", resume Task {task} with its same implementer and reviewer, run any dependent tasks that were skipped because of it, then redo the runtime verification, holistic, security, and final reviews for the changed work.`
    - Round 0 keeps today's keys and prompt byte for byte.
  - **Tests (using the fake runtime in `engine.test.ts`):**
    - granting on an exhausted task re-opens the run, sends the resume prompt once, switches to the ship model and back, and ends `succeeded`;
    - grants are rejected for a running run, a non-exhausted task, `passes` 0 or 11, and a second concurrent grant;
    - after `shutdown` mid-round, a new engine's `resumeAll` finishes the round without a second send;
    - a round-0 run's event keys are unchanged.
- **Acceptance:** all new engine tests pass; existing engine tests pass unchanged.
- **Validation:** `pnpm --filter ./packages/engine test && pnpm typecheck`

### Task 6: Web UI grant control

- **Depends on:** Task 3
- **Worker ownership:** `apps/web/src/ui/RunView.tsx`, `apps/web/src/api.ts`, `apps/web/src/ui/App.module.css`, `apps/web/test/RunView.test.tsx`, `apps/web/test/api.test.ts`, `apps/web/test/fixtures.ts`
- **Work:**
  - **`api.ts`:** add `grantPasses(runId, task, passes)` → `POST /api/runs/${encodeURIComponent(runId)}/tasks/${task}/passes` with `grantPassesRequestSchema.parse({ passes })`, parsed by `grantPassesResponseSchema`. Follow `approve` and `stop` (~lines 58–68).
  - **`RunView.tsx`, `ActionCard` task rows (~line 1186):**
    - change the label to `pass {task.pass} of {task.budget}`;
    - when the run status is `succeeded` and `task.status === "exhausted"`, render:
      - a labelled number input ("Extra passes for Task N", min 1, max 10, default 1);
      - an **Add passes** button.
    - Pass an `onGrantPasses(task, passes)` callback and `submitting` down from the parent.
    - Implement the callback the way `approve` does at ~line 283: lock guard, `setSubmitting`, call `api.grantPasses`, then `api.run(runId)`, `setInitial` and `mergeEvents`, and show errors through the existing action-error display.
    - Disable the button while submitting.
  - **`App.module.css`:** a `.taskGrant` row inside `.taskRow` spanning `grid-column: 1 / -1`, using the existing `.secondaryButton` for the button.
  - **Tests:**
    - the reproduction test now passes;
    - the label reads `of 5` for `budget: 5`;
    - clicking with input 2 calls the stubbed fetch with the right URL and body;
    - no control appears while the run is running or for accepted tasks;
    - add an `api.test.ts` case for `grantPasses`.
- **Acceptance:** the reproduction test passes; the web suite passes.
- **Validation:** `pnpm --filter ./apps/web test && pnpm --filter ./apps/web typecheck && pnpm --filter ./apps/web lint`

## Wave 3

### Task 7: Server route and fake runtime

- **Depends on:** Task 5
- **Worker ownership:** `apps/server/src/app.ts`, `apps/server/src/server.test.ts`, `apps/server/src/runtime/fake.ts`, `README.md` (fake runtime section only)
- **Work:**
  - **`app.ts`:** add `POST /api/runs/:id/tasks/:task/passes` beside the approval route (~line 316), with the same `ensureActive` and `parseBody` pattern.
    - Parse the body with `grantPassesRequestSchema.strict()`.
    - Parse `:task` as a positive integer, otherwise 400.
    - Return 404 when the run is missing.
    - Call `engine.grantPasses`; map `GrantPassesError` to 409 with its message.
    - Return `{ run }` from the updated projection.
  - **`fake.ts`:** when `PETALS_FAKE_EXHAUSTED=1`:
    - `readShipProgress` returns Task 8 accepted plus `{ task: 9, pass: 3, budget: 3, status: "exhausted" }`;
    - once the fake has received a send containing "The user granted Task 9", it returns Task 9 as `{ pass: 4, budget: 5, status: "accepted" }`.
    - Default behaviour without the flag is unchanged.
  - **`README.md`:** one line in the Fake runtime section documenting `PETALS_FAKE_EXHAUSTED=1`.
  - **Tests in `server.test.ts`:**
    - 404 for an unknown run, 400 for `passes: 0`, and 409 for a running run;
    - with the fake flag, a full run then a grant reaches `succeeded` again, and the second-round keys and resume send are recorded.
- **Acceptance:** route tests pass. The runtime checks in Verification pass, including the original symptom (an exhausted row with no button) on the untouched code.
- **Validation:** `pnpm --filter ./apps/server test && pnpm test && pnpm typecheck && pnpm lint`
