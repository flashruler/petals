# Petals MVP — Implementation Plan

## Objective

A local web app (petals) where you post an issue, pick a T3 project, and watch it move through
your `/flow` workflow as a CodePipeline-style pipeline: Source → Study → Spec (two approval
gates) → Ship → Done. Each stage runs in a real T3 Code thread. Petals approves the gates and
does the ship relay itself. If the MVP proves the idea, the same structure (pipelines as data,
an event-log engine, adapter ports, shared contracts) scales up without a rewrite.

## Scope

### In scope

- A pnpm TypeScript workspace: `packages/contracts` (zod), `packages/engine`, `apps/server` (Hono), `apps/web` (React + Vite).
- A pipeline definition as data for the built-in `flow` pipeline: stages, actions (`agent-turn`, `approval`, `ship-relay`), and the prompts that point at the existing skill files.
- A durable engine: an append-only event log plus projected run state in SQLite through Drizzle, resumed on server start.
- A T3 adapter over T3's `/mcp` endpoint: token minting, project list, thread launch in a new worktree, send, wait for the turn, active children, model configure, and reading the orchestrator's progress file.
- Petals as the ship relay: switch the model, send the orchestrator prompt, wait for idle and no active children (checked twice), then switch back.
- Manual intake form behind an `IssueSource` port.
- A UI with a runs list, a run view (stage columns, action cards with status and duration, approval card with Approve / Request changes and a comment, a "Needs you in T3" card, links to threads, live updates over SSE), and a new-issue form.

### Out of scope

- Jira, GitHub, or other intake adapters (the port exists; adapters come later).
- Multi-user auth and remote or hosted deploy (the server binds to 127.0.0.1 only).
- A pipeline editor UI (pipelines are edited as code or data).
- Answering T3 pending requests (tool approvals, question tools) from inside petals; they link to T3.
- Codex-provider parity for study and spec; per-pass threads controlled by petals.
- Notifications, metrics dashboards, and run cancellation beyond "Stop" interrupting the thread.
- Migrating to Postgres (only kept possible).

## Acceptance Criteria

- `pnpm install && pnpm typecheck && pnpm lint && pnpm test` pass from the repo root.
- `pnpm dev` serves the UI and API on localhost. The API binds to 127.0.0.1 only.
- Posting an issue against a T3 project creates a run whose T3 thread starts in a new worktree on branch `feat/petals-<run-short-id>`. The run view shows Source as succeeded and Study as in progress, with a link to the thread.
- Study finishing moves the run to Spec. Each spec gate appears as an approval action. Request changes sends the comment and the stage reruns. Approve sends the approval and the run advances.
- In Ship, petals switches the thread's model to the ship model and sends the orchestrator prompt. The stage succeeds only after the thread is idle with no active children on two consecutive checks. Petals then switches the model back. Per-task rows (`Task N · pass P of 3 · status`) update from the progress file.
- If the petals server restarts during a running action, the run resumes when it starts again: it waits on the same thread and creates no duplicate threads or messages.
- A turn that ends without a valid `petals` block, a failed run, or a pending T3 request appears as a failed or needs-you action with a reason and a link, never as a silent hang.

## Constraints

- Node ≥ 22.13 (installed: 22.23). ESM only (`"type": "module"`).
- Every T3 call goes through `apps/server/src/t3/`. No other module spawns `t3` or speaks MCP.
- The T3 token is minted at startup with `~/.t3/bin/t3 auth session issue --subject mcp-client --token-only --ttl 1d`, held only in memory, never logged, and never written to SQLite or disk.
- Skill files are referenced by path (`~/.claude_work/skills/{study,spec}/SKILL.md`, `~/.codex/skills/three-pass-orchestrator/SKILL.md`), never copied into petals.
- Ship-relay model selections and the provider-instance picker (`~/.claude_work/skills/ship-plan/pick-account.sh`) come from the `flow` pipeline definition's config, with the values ship-plan/SKILL.md uses today. They are not hard-coded in engine logic.
- Pipelines are data validated by contracts. The engine knows action types, never specific stages.
- Stage state changes only by appending events. Projections are rebuilt from events.
- Smallest change that fully works (ponytail): no options, layers, or dependencies beyond this plan.

## Verification

- **Baseline checks:** the repo has no code yet, so Task 2 records "none: greenfield". From Task 3 on: `pnpm typecheck`, `pnpm lint`, `pnpm test`.
- **Reproduction:** Runtime: check 1, because the feature does not exist yet and no test can import code that isn't there. On the untouched repo, `pnpm dev` fails (no script) and nothing serves on `http://localhost:5173`, so there is no way to post an issue.
- **Runtime checks:** (web, through T3 preview tools; real T3 run, roughly one small `/flow` worth of usage)
  Setup: `git init /tmp/petals-sandbox` with one committed `README.md` and `package.json` (`"type":"module"`, vitest dev dependency, `"test":"vitest run"`); `~/.t3/bin/t3 project add /tmp/petals-sandbox`; T3 Code app running.
  1. Repo root → `pnpm dev` → open `http://localhost:5173`: the runs list loads with zero runs. (On untouched code: the command fails and the page is unreachable. This is the symptom.)
  2. New issue → title "Add slugify", body "Add `src/slugify.js` exporting `slugify(str)` (lowercase, trim, non-alphanumerics → single hyphen) with a vitest test.", project `petals-sandbox` → Submit: the run view opens. Source succeeded, Study in progress, the thread link opens the T3 thread in a worktree branch `feat/petals-…`.
  3. Wait: Study succeeds with a summary. Spec reaches the "Approve outline" approval card.
  4. Request changes with the comment "keep it to one wave": Spec reruns and returns to the outline approval. Approve, then wait for "Approve spec" and approve it.
  5. Ship: an action shows the model switch, and per-task rows appear and advance. While a child delegate is running and the parent thread is idle, Ship stays in progress (it does not succeed early).
  6. While Ship is in progress, stop `pnpm dev` and start it again: the run view shows the same run still in progress on the same thread link. No new thread appears in `t3 thread list --project /tmp/petals-sandbox`.
  7. Ship finishes: the stage succeeds, the run shows Done, and the thread's model is switched back (check with `t3 thread show <id> --json`).
  8. Edit the run's stored prompt for Study to omit the `petals` block (or use the engine's fault-injection flag `PETALS_FAKE_BAD_TURN=1` with the fake runtime): the action shows "failed: turn ended without a petals result" with a thread link.

## Execution Protocol

- Execute this plan with `$three-pass-orchestrator` (via `/ship-plan` in Claude Code); models are chosen there, not here.
- Give each task its own maximum of three implementation passes.
- Preserve the dependency waves and file-ownership boundaries below.

## Task 1: Save Spec Documentation

Create `specs/2026-10-30-1028-petals-mvp/` and save the approved planning artifacts:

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
- **Worker ownership:** `specs/2026-10-30-1028-petals-mvp/baseline.md`
- **Work:** Record in `baseline.md` that no baseline checks exist (greenfield: only README.md, package.json, .gitignore). Add no test. The orchestrator runs runtime check 1 on the untouched code. Change no production code.
- **Acceptance:** `baseline.md` says "none: greenfield". Runtime check 1 on the untouched repo shows `pnpm dev` failing and `http://localhost:5173` unreachable, with a screenshot of the unreachable page.
- **Validation:** `cd ~/dev/petals && pnpm dev; echo "exit=$?"` (expect a nonzero exit, missing script)

## Wave 1

### Task 3: Workspace scaffold and contracts

- **Depends on:** Task 2
- **Worker ownership:** root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.workspace.ts` (or the root vitest config), lint and format config (`oxlint`/`eslint` plus `prettier`, one of each, minimal), `.gitignore` additions, and `packages/contracts/**`
- **Work:**
  - Create the pnpm workspace (`apps/*`, `packages/*`) with root scripts `dev`, `typecheck`, `lint`, `test` that fan out with `pnpm -r`. Use TypeScript ~6.0 to match `~/dev/pi-agent-gui`, strict mode, and `"type":"module"`.
  - `packages/contracts` exports zod schemas and inferred types:
    - `PipelineDefinition { id, version, name, config: Record<string, unknown>, stages: Stage[] }`
    - `Stage { id, name, actions: Action[] }`
    - `Action`: a discriminated union on `type`:
      - `agent-turn { id, name, prompt (template string with {{issue.title}}, {{issue.body}}, {{run.comment}}) }`
      - `approval { id, name, sendOnApprove, sendOnChanges }`
      - `ship-relay { id, name, prompt, shipModel, returnModel, instancePicker }`
    - `Issue { id, source: "manual", title, body, projectId, createdAt }`
    - `Run { id, issueId, pipelineId, pipelineVersion, threadId | null, worktreeBranch, status }`
    - `RunEvent`: a discriminated union, for example `run.created`, `action.started`, `action.succeeded`, `action.failed`, `action.needs_input`, `action.needs_user_in_t3`, `approval.approved`, `approval.changes_requested`, `ship.task_progress`, `run.succeeded`, `run.failed`, each with `runId`, `seq`, `at`
    - `PetalsTurnResult { status: "done"|"needs_input"|"failed", summary, question? }` and a `parsePetalsBlock(text)` helper that pulls the last fenced ` ```petals ` JSON block from a reply
    - API schemas (request and response) for `GET /api/projects`, `POST /api/issues`, `GET /api/runs`, `GET /api/runs/:id`, `POST /api/runs/:id/approvals/:actionId`, `POST /api/runs/:id/stop`, `GET /api/runs/:id/events` (SSE of `RunEvent`)
- **Acceptance:** `pnpm install` works. Contracts typecheck. Unit tests cover the schema round-trip for each action and event variant, and `parsePetalsBlock` (valid block, last-of-many, missing block → null, invalid JSON → null).
- **Validation:** `pnpm install && pnpm typecheck && pnpm lint && pnpm --filter @petals/contracts test`

### Task 4: T3 capability probe

- **Depends on:** Task 2
- **Worker ownership:** `probes/t3-probe.mjs`, `docs/t3-capabilities.md`
- **Work:**
  - Write a zero-dependency Node script. Run it with `node probes/t3-probe.mjs <projectPath>` against the running T3 Code app. It speaks MCP Streamable HTTP (JSON-RPC `initialize`, `tools/list`, `tools/call`) with `fetch`.
  - Get the origin from `~/.t3/userdata/server-runtime.json` and mint a token with `~/.t3/bin/t3 auth session issue --subject mcp-client --token-only --ttl 1h`.
  - Prove and record, with the exact request and response shapes:
    1. `/mcp` accepts the token, and `tools/list` contains `t3_project_list`, `t3_thread_launch`, `t3_thread_send`, `t3_thread_wait`, `t3_thread_read`, `t3_thread_list`, `t3_thread_configure`, `t3_pending_request`, `t3_worktree_status`.
    2. `t3_thread_launch` with `workspaceStrategy` worktree (base = the project's current branch, branch `feat/petals-probe-<ts>`) and a one-line prompt: `Reply with exactly: \`\`\`petals {"status":"done","summary":"ok"} \`\`\``. Then `t3_thread_wait` returns, and `t3_thread_read` exposes the reply text and the worktree path.
    3. `t3_thread_list` with `includeSubagents:true` lists child threads with `parentThreadId`, or record exactly what it returns.
    4. `t3_thread_configure` with a model change on that thread succeeds from an outside client, then change it back.
    5. The `runtimeModeCeiling` and access a `mcp-client` session gets by default (supervised versus approval-required), and whether it blocks the thread from running edits.
  - Interrupt or archive the probe thread afterwards. Write `docs/t3-capabilities.md` with each result (works / does not work / differs), the shapes the adapter must use, and the T3 version (`~/.t3/bin/t3 --version`).
- **Acceptance:** The doc lists results 1–5 with captured request and response JSON (tokens redacted). Any capability that fails is flagged at the top as **BLOCKER**, with the workaround the adapter will use (for example falling back to the `t3 thread` CLI).
- **Validation:** `node probes/t3-probe.mjs ~/dev/petals` exits 0 and prints a summary matching the doc.

## Wave 2

### Task 5: Engine

- **Depends on:** Task 3
- **Worker ownership:** `packages/engine/**`
- **Work:**
  - Ports (interfaces only):
    - `AgentRuntime`: `launchRun({projectId, branch, prompt}) → {threadId}`, `send(threadId, text)`, `waitForTurn(threadId) → {replyText, pendingRequest?: boolean, failed?: string}`, `activeChildren(threadId) → number`, `configureModel(threadId, selection)`, `readShipProgress(threadId) → TaskProgress[]`, `pickInstance(kind)`
    - `EventStore`: `append(event)`, `list(runId)`, `incompleteRuns()`
    - `Clock`
  - `createEngine({runtime, store, clock, pipelines})`:
    - `startRun(issue)`
    - `approve(runId, actionId, {decision, comment})`
    - `stop(runId)`
    - `resumeAll()` on boot
    - `subscribe(runId, listener)`
  - Execution rules:
    - Actions in a stage run in order. A stage succeeds when all its actions do, and stages run in order.
    - `agent-turn`: render the template, send it (or launch the thread for the first action), wait, then `parsePetalsBlock`. `done` → succeeded. `needs_input` → `action.needs_input` with the question, and the next approval action uses it. `failed` or a missing block → failed. `pendingRequest` → `needs_user_in_t3`, and keep waiting.
    - `approval`: wait for `approve()`. On changes, send `sendOnChanges` + comment and re-run the preceding `agent-turn` of the same stage. On approve, send `sendOnApprove` and go back to that turn until it reports `done` (the spec stage passes through both gates this way).
    - `ship-relay`:
      1. `pickInstance`, then `configureModel(ship)`.
      2. Send the prompt.
      3. Loop: `waitForTurn`, and `readShipProgress` → `ship.task_progress` events. Stop only when the turn ended and `activeChildren == 0` on two consecutive checks.
      4. Always `configureModel(return)` (in finally, including on failure or stop).
  - Event-sourced: state is a pure `project(events)` reducer. Every side effect is preceded by an `action.started` event carrying an idempotency key. On resume, an action with `action.started` and no terminal event re-attaches with `waitForTurn` instead of sending again. A launch whose `threadId` was not recorded is looked up by worktree branch before relaunching.
  - Define the built-in `flow` pipeline in `packages/engine/src/pipelines/flow.ts`:
    - Source (auto-succeeds).
    - Study: `agent-turn` "Read ~/.claude_work/skills/study/SKILL.md and follow it with this issue as $ARGUMENTS … then end with a petals block".
    - Spec: `agent-turn` (spec SKILL.md with "Fix or build what the study above found: …", told not to use the question tool and to end with a `needs_input` petals block at each approval point), `approval` "Approve outline", `approval` "Approve spec".
    - Ship: `ship-relay` with the orchestrator prompt from `~/.claude_work/skills/ship-plan/SKILL.md` step 5.4 and its model values in `config`.
- **Acceptance:** Vitest unit tests with an in-memory store and a scripted fake runtime cover:
  - the happy path to `run.succeeded`
  - changes requested then approved
  - a missing petals block → failed
  - a pending request → `needs_user_in_t3`
  - ship not succeeding while children are active after an idle turn
  - the return model configured after a ship failure
  - resume after a simulated crash at each action type, with no duplicate send or launch
  - stop
- **Validation:** `pnpm --filter @petals/engine test && pnpm typecheck`

### Task 6: T3 adapter

- **Depends on:** Task 3, Task 4
- **Worker ownership:** `apps/server/src/t3/**`, `apps/server/package.json` (dependencies only: `@modelcontextprotocol/sdk`, `hono`, `@hono/node-server`, `drizzle-orm`, `zod`, plus dev `vitest`), `apps/server/tsconfig.json`
- **Work:**
  - Implement `AgentRuntime` (from `@petals/engine`) plus `listProjects()`, using the shapes recorded in `docs/t3-capabilities.md`. If that doc flags a BLOCKER, implement its recorded workaround instead.
  - Mint the token at construction and re-mint on a 401. Keep it in memory only and redact it from errors.
  - `readShipProgress`: get the worktree path (`t3_worktree_status` / `t3_thread_read`), run `git -C <path> rev-parse --git-dir`, read `three-pass-progress.md`, and parse the `Task N · pass P of 3 · status` lines. A missing file means `[]`.
  - `pickInstance`: run the configured `pick-account.sh` and trim its output.
  - `waitForTurn`: loop `t3_thread_wait` on timeout, then read the newest assistant reply text. Report the `pendingRequestCount > 0` state.
- **Acceptance:** Unit tests with recorded fixtures from the probe doc cover the progress-line parser (all statuses, a missing file), the wait-timeout loop, token re-mint on 401, and token redaction. A live smoke test (`PETALS_LIVE_T3=1`), skipped by default, runs launch, wait, and read against real T3.
- **Validation:** `pnpm --filter @petals/server test -- src/t3 && pnpm typecheck`; optionally `PETALS_LIVE_T3=1 pnpm --filter @petals/server test -- src/t3`

### Task 7: Web UI

- **Depends on:** Task 3
- **Worker ownership:** `apps/web/**`
- **Work:**
  - React 19 + Vite (versions matching `~/dev/pi-agent-gui/package.json`). Dev proxy `/api` → `http://127.0.0.1:4000`. No UI library; plain CSS modules.
  - Routes:
    - `/` lists runs: title, project, current stage, status, age.
    - `/new` is the issue form: title, body, and a project select from `GET /api/projects`.
    - `/runs/:id` is the run view: a horizontal row of stage columns, CodePipeline style. Each column has a status header (Pending / In progress / Succeeded / Failed / Needs you). Each action is a card with status, duration, last summary, and a "View in T3" link (`t3-thread://v1/<threadId>`, falling back to showing the id).
  - The approval card shows the question or summary text, a comment box, and Approve / Request changes. The Ship column lists task rows with pass and status. A "Needs you in T3" card links to the thread. There is a Stop button.
  - Live updates over `EventSource` to `/api/runs/:id/events`, folded with the same `project(events)` reducer from `@petals/engine`. If importing the engine into the browser is a problem, move the reducer into contracts and note the change in the PR.
  - Typed fetch helpers validate responses with contract schemas.
- **Acceptance:** `pnpm --filter @petals/web build` succeeds. Component tests (vitest + Testing Library + jsdom) render the run view from a fixture event list: stage statuses, the approval card (buttons call the API helper with the right body), and task rows.
- **Validation:** `pnpm --filter @petals/web test && pnpm --filter @petals/web build`

## Wave 3

### Task 8: Server API and wiring

- **Depends on:** Task 5, Task 6
- **Worker ownership:** `apps/server/src/**` except `apps/server/src/t3/**`, `apps/server/drizzle/**` (migrations), `apps/server/drizzle.config.ts`
- **Work:**
  - Drizzle SQLite schema (`issues`, `runs`, `run_events` with `(run_id, seq)` unique), implementing `EventStore` with SQLite through `node:sqlite` or `better-sqlite3`, whichever Drizzle supports cleanly on Node 22. Use a DB file at `~/.petals/petals.sqlite`, overridable with `PETALS_DB`.
  - Hono app on `127.0.0.1:4000` implementing the contracts' routes, validating input with contract schemas. SSE streams stored events, then live ones.
  - A manual `IssueSource` behind its port (`create(input) → Issue`).
  - Composition root: build the T3 adapter, store, and engine with the `flow` pipeline, call `engine.resumeAll()` on boot, and shut down gracefully on SIGINT.
  - Fake-runtime mode `PETALS_RUNTIME=fake` (scripted from a fixture, with `PETALS_FAKE_BAD_TURN=1` support) for tests and offline dev.
- **Acceptance:** Integration tests (Hono `app.request`, fake runtime, temp DB) cover: create issue → run through to succeeded with approvals posted via the API; SSE delivers events in order; restart (new app instance on the same DB) resumes an in-progress run with no duplicate runtime calls; invalid bodies → 400.
- **Validation:** `pnpm --filter @petals/server test && pnpm typecheck`

## Wave 4

### Task 9: End-to-end integration

- **Depends on:** Task 7, Task 8
- **Worker ownership:** root `package.json` (the `dev` script only), `e2e/**`, `README.md`
- **Work:**
  - Make `pnpm dev` start the server and web together (`pnpm -r --parallel dev`, or `concurrently` only if `-r --parallel` cannot do it).
  - Add one end-to-end test that boots the server with `PETALS_RUNTIME=fake` and a temp DB, posts an issue through the HTTP API, approves both gates, and asserts the run succeeds and the events match the pipeline.
  - Update the README: setup, `pnpm dev`, fake mode, how the T3 token is minted, the sandbox runtime-check recipe, and the architecture (ports, event log, pipelines as data) with the scale-up path (Jira adapter, Postgres driver, auth middleware).
- **Acceptance:** `pnpm test` at the root includes the e2e test and passes. `pnpm dev` serves both apps (runtime check 1 now passes).
- **Validation:** `pnpm install && pnpm typecheck && pnpm lint && pnpm test`
