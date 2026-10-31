# Orchestrator Model Selector and Media Attachments — Implementation Plan

## Objective

On the manual intake form, the user can choose which model runs the study and spec thread, and attach images and files that the agent sees from the first turn. When no model is chosen, the thread runs on Claude Opus 5.5. Codex is used for study/spec only when the user picks it.

## Scope

### In scope

- An "Orchestrator model" dropdown on the intake form, listing every enabled T3 provider and model, with "Default — Claude Opus 5.5" preselected.
- Default resolution: Claude Opus 5.5 on the instance returned by `pick-account.sh claude`, the same picker Ship already uses.
- Removing the launch fallback that picked the first T3 provider (today `codex` / `gpt-6.1-sol`).
- A file input on the intake form (up to 8 files). The server uploads each file to T3 and sends them as attachments on the first message of the run thread.
- `GET /api/models`, and multipart support on `POST /api/issues`.

### Out of scope

- Separate models for study and spec (they share one thread; this would need a `configureModel` between stages).
- Reasoning-effort or other model option controls on the form.
- Showing attachments or the chosen model on the run page.
- Attaching files to approval comments or later turns.
- Storing file bytes in Petals (T3 keeps them).
- Changing Ship's model relay.

## Acceptance Criteria

- A run created without choosing a model launches its thread on `claude-opus-5-5`, using the instance returned by the `claude` picker. It never falls back to a Codex provider.
- A run created with an explicit model choice launches on exactly that `{instanceId, model}`, including Codex models.
- A model choice that `GET /api/models` does not list is rejected with HTTP 400, and no run is created.
- Files attached on the form reach T3. `t3_thread_launch` receives `attachments` with the ids T3 returned, and the issue stores their metadata (`type`, `id`, `name`, `mimeType`, `sizeBytes`).
- More than 8 files, an image over 10 MB, a file over 50 MB, or a request over 100 MB is rejected with HTTP 400 or 413 before any run is created.
- If any upload fails, no run is created and the form shows the error.
- The existing JSON `POST /api/issues` keeps working.

## Constraints

- Contracts live in `packages/contracts` as zod schemas. Request bodies are parsed with `.strict()` at the server boundary (`apps/server/src/app.ts:116`).
- `issueSchema` gains only optional fields, so stored issues and existing fixtures stay valid. Issues are stored as JSON (`apps/server/src/db/schema.ts:10-16`), so no migration is needed.
- Do not touch the uncommitted branch-slug change in `packages/engine/src/index.ts:1503-1508` or its tests. It is separate work that is already in the tree.
- Add no dependencies. Use `hono/body-limit` (hono is already installed) and the platform `FormData`/`File`.
- The server only accepts local requests (`app.ts:59-71`). Keep that.

## Verification

- **Baseline checks:** `pnpm typecheck`, `pnpm lint`, `pnpm test`. Run them on the untouched code in Task 2; failures there are pre-existing.
- **Reproduction:** A new engine test, "starts the orchestrator thread on Claude when no model is chosen". It starts a run from an issue without `modelSelection`, with a fake runtime whose `pickInstance("claude")` returns `fake-claude-instance`. It asserts that the first `launchRun` call received `modelSelection: { instanceId: "fake-claude-instance", model: "claude-opus-5-5" }`. On untouched code `launchRun` gets no model, and the T3 runtime picks the first provider (`codex` / `gpt-6.1-sol`, `apps/server/src/t3/index.ts:678-696`), so the test fails.
- **Runtime checks (web, live T3):** Launch with `pnpm dev` and open the web URL Vite prints.
  1. On untouched code (Task 2 only): intake form → create a run in the `petals` project with no other input → open the T3 thread it launches → the model is `gpt-6.1-sol` (the original symptom). Stop the run afterwards.
  2. Intake form → the "Orchestrator model" dropdown shows "Default — Claude Opus 5.5" selected, and one group per enabled T3 provider listing its models.
  3. Leave the default, attach one PNG screenshot, enter a title, create the run → the T3 thread runs on Claude Opus 5.5, its first message shows the PNG, and the study reply refers to the image.
  4. Create another run with `Codex Main → gpt-6.1-sol` chosen → that T3 thread runs on `gpt-6.1-sol`.
  5. Pick 9 files → the form shows an error and does not submit.
  6. Stop and archive every run created during the checks.

## Execution Protocol

- Execute this plan with `$three-pass-orchestrator` (via `/ship-plan` in Claude Code); models are chosen there, not here.
- Give each task its own maximum of three implementation passes.
- Preserve the dependency waves and file-ownership boundaries below.

## Task 1: Save Spec Documentation

Create `specs/2026-10-31-0844-orchestrator-model-and-attachments/` and save the approved planning artifacts:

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
- **Worker ownership:** `specs/2026-10-31-0844-orchestrator-model-and-attachments/baseline.md`, `packages/engine/test/engine.test.ts` (new test only)
- **Work:** Run `pnpm typecheck`, `pnpm lint` and `pnpm test` on the untouched code, and record every failure in `baseline.md`. Add the reproduction test from the Verification section to `packages/engine/test/engine.test.ts`:
  - Extend the test fake's `launchRun` input type (`engine.test.ts:186-191`) with an optional `modelSelection`, so the test compiles.
  - Make its `pickInstance("claude")` return `fake-claude-instance`.
  - Confirm the test fails because `modelSelection` is undefined, not because of a setup error.
  
  Change no production code.
- **Acceptance:** `baseline.md` lists the pre-existing failures (or "none"). The reproduction test fails because no Claude model selection reaches `launchRun`. Runtime check 1 shows `gpt-6.1-sol` on the untouched code.
- **Validation:** `pnpm --filter @petals/engine test -- -t "orchestrator thread on Claude"`

## Wave 1

### Task 3: Contracts and engine launch model

- **Depends on:** Task 2
- **Worker ownership:** `packages/contracts/src/index.ts`, `packages/contracts/test/contracts.test.ts`, `packages/engine/src/index.ts` (excluding the uncommitted slug lines 1503-1508), `packages/engine/src/pipelines/flow.ts`, `packages/engine/test/engine.test.ts`
- **Work:**
  - In contracts, add:
    - `modelSelectionSchema = z.object({ instanceId: z.string().min(1), model: z.string().min(1) })`
    - `attachmentSchema = z.object({ type: z.enum(["image","file"]), id: z.string().min(1), name: z.string().min(1), mimeType: z.string().min(1), sizeBytes: z.number().int().min(0) })`
    - `modelsResponseSchema = z.object({ providers: z.array(z.object({ instanceId, name, kind, models: z.array(z.object({ id, label: z.string().optional() })) })) })`
    
    Add optional `modelSelection` and `attachments: z.array(attachmentSchema).max(8)` to `issueSchema` (`contracts/src/index.ts:55`), and optional `modelSelection` to `createIssueRequestSchema` (`:229`). Export the inferred types.
  - In `flow.ts:3-8`, add `launchModel: "claude-opus-5-5"` to `flowConfig`. If the pipeline `config` schema in contracts rejects unknown keys, extend it.
  - In the engine, extend the `AgentRuntime.launchRun` input (`engine/src/index.ts:49`) with required `modelSelection: ModelSelection` and optional `attachments: Attachment[]`. At the launch call (`:496-499`), pass `issue.modelSelection` when set. Otherwise pass `{ instanceId: await runtime.pickInstance("claude", pipeline.config.instancePicker), model: pipeline.config.launchModel }`. Pass `issue.attachments` when it is non-empty.
  - Update the engine test fake. Make the Task 2 reproduction pass, and add a test that an explicit `issue.modelSelection` is passed through unchanged without calling the picker.
- **Acceptance:** The reproduction passes. An explicit selection passes through. Attachments reach `launchRun`. Stored issues without the new fields still parse.
- **Validation:** `pnpm --filter @petals/contracts test && pnpm --filter @petals/engine test && pnpm --filter @petals/engine typecheck`

## Wave 2

### Task 4: T3 runtime — explicit launch model, attachments, model list, upload

- **Depends on:** Task 3
- **Worker ownership:** `apps/server/src/t3/index.ts`, `apps/server/src/t3/index.test.ts`, `apps/server/src/t3/fixtures.test-support.ts`
- **Work:**
  - **Check first:** before writing the upload code, find out how T3 authenticates the upload POST. Read `t3_attachment_prepare_upload` handling in the T3 source at `/tmp/t3research/t3code` (grep `prepare_upload` / `relativeUrl`). If that checkout is missing, run one live probe in the style of `probes/t3-probe.mjs`. Record the finding in a code comment.
  - Delete `modelForLaunch` (`t3/index.ts:678-696`). In `launchRun`, send `modelSelection: input.modelSelection` and, when there are any, `attachments: input.attachments`, to `t3_thread_launch` (`:741-752`).
  - Add `listModels()`. It calls `orchestrator_capabilities` and returns providers with no `constraints` and at least one model, mapped to `{ instanceId: providerInstanceId, name: displayName, kind: driverKind, models: [{ id, label }] }`.
  - Add `uploadAttachment({ name, mimeType, bytes })`:
    - Set `type` to `image` for `image/gif|jpeg|png|webp`, otherwise `file`.
    - Reject images over 10 MB and files over 50 MB with an error tagged as a client error.
    - Call `t3_attachment_prepare_upload`, then POST the exact bytes to `new URL(relativeUrl, origin)`, using the same fetcher and whatever auth the check found.
    - Return `{ type, id: attachmentId, name, mimeType, sizeBytes }`.
    
    Add both methods to the return type of `createT3Runtime` (`:336-341`).
  - Tests:
    - Update the assertion at `index.test.ts:369` to pass an explicit selection.
    - Add a test that a capabilities list with Codex first never affects the launch model.
    - Add a test that attachments are forwarded to the launch call.
    - Add a test that `listModels` drops disabled providers.
    - Add a test that `uploadAttachment` prepares, posts the bytes, and returns the metadata.
    - Add a test that it rejects oversize files.
- **Acceptance:** No code path picks a launch model from provider order. All new tests pass.
- **Validation:** `pnpm --filter @petals/server test -- src/t3 && pnpm --filter @petals/server typecheck`

### Task 5: Server routes and fake runtime

- **Depends on:** Task 3
- **Worker ownership:** `apps/server/src/app.ts`, `apps/server/src/server.ts` (only if wiring types need it), `apps/server/src/runtime/fake.ts`, `apps/server/src/server.test.ts`
- **Work:**
  - Extend `RuntimeWithProjects` (`app.ts:13`) with `listModels()` and `uploadAttachment()`, using the Task 4 signatures.
  - Add `GET /api/models`. It returns `{ providers }`, or 502 `{ error: "Could not load models." }`, following the pattern of `/api/projects` (`app.ts:73-82`).
  - In `POST /api/issues` (`:114-128`), apply `bodyLimit` from `hono/body-limit` at 100 MB.
    - For `multipart/form-data`, read the fields:
      - `title`, `body` and `projectId`;
      - an optional `modelSelection` (a JSON string, parsed with `modelSelectionSchema.strict()`);
      - 0–8 `attachments` files.
      
      Validate the text fields with `createIssueRequestSchema.strict()`.
    - Otherwise, keep the existing JSON path.
    - Reject a `modelSelection` that `listModels()` does not list with 400 "Model not available."
    - Return 400 for more than 8 files.
    - Upload each file through `runtime.uploadAttachment` before `issueSource.create`. Map the client size error to 400 and other upload failures to 502.
    - Pass `attachments` and `modelSelection` into the issue.
  - In the fake runtime:
    - `listModels` returns one Codex and one Claude provider;
    - `uploadAttachment` returns `fake-attachment-N` metadata;
    - `launchRun` records `modelSelection` and `attachments`.
  - `server.test.ts` cases:
    - `GET /api/models`;
    - a multipart create with one PNG stores the attachment metadata and launches with it;
    - 9 files → 400;
    - an unknown model → 400;
    - an upload failure → no run;
    - the JSON create still works.
- **Acceptance:** All new route tests pass. The e2e test (`e2e/server.test.mjs`) still passes.
- **Validation:** `pnpm --filter @petals/server test && pnpm --filter @petals/server typecheck && pnpm test`

### Task 6: Intake form and API client

- **Depends on:** Task 3
- **Worker ownership:** `apps/web/src/ui/NewIssue.tsx`, `apps/web/src/api.ts`, `apps/web/src/ui/App.module.css` (only if new hooks are needed), `apps/web/test/api.test.ts`, `apps/web/test/fixtures.ts`
- **Work:**
  - In `api.ts`, add `models()`, which fetches `/api/models` and parses the response with `modelsResponseSchema`. Change `createIssue` to take a `FormData` and POST it as multipart. `request()` (`api.ts:14-27`) must not set the JSON content-type header when the body is a `FormData`.
  - In `NewIssue.tsx`, after the project select, add a labelled `Orchestrator model` select:
    - The first option is `Default — Claude Opus 5.5`, with value `""`.
    - Next comes one `<optgroup label={provider.name}>` per provider. Each option's value is `JSON.stringify({ instanceId, model: id })` and its text is `label ?? id`.
    - Below the select, the hint "Runs study and spec. Codex is used only if you pick it."
    - Load the list with `api.models()`, following the projects effect (`NewIssue.tsx:13-19`). If loading fails, show only the default option.
  - Add a labelled `Attachments` file input, `name="attachments"`, `multiple`.
  - On submit, build the `FormData` from the form, dropping an empty `modelSelection`. If more than 8 files are chosen, show an error with `role="alert"` and do not send.
  - Use the existing `.issueForm` styles. Add CSS only if the file input needs it.
  - Tests in `api.test.ts`: `models()` parses the response; `createIssue` sends multipart without the JSON header. Update `fixtures.ts` if needed.
- **Acceptance:** The form submits title, details, project, the optional model and files. Runtime checks 2–5 pass.
- **Validation:** `pnpm --filter @petals/web test && pnpm --filter @petals/web typecheck && pnpm --filter @petals/web lint`
