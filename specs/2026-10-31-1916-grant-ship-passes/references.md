# References for Grant Ship Passes

## Similar Implementations

### Approval submission (engine)

- **Location:** `packages/engine/src/index.ts:1743-1823`
- **Relevance:** a user action that appends an event to a run and must not race with other writers.
- **Key patterns:** validate the projection, then re-validate inside the `append` guard callback; throw typed errors (`ApprovalReviewError`) for the route to map.
- **Cautions:** `approve` needs a running run; `grantPasses` needs a succeeded one and then calls `launchDrive`.

### Ship relay

- **Location:** `packages/engine/src/index.ts:1123-1350`
- **Relevance:** the code re-run for each grant round.
- **Key patterns:** the keys `ship`, `configure-ship`, `send-ship-prompt` and `configure-return`; `sendDelivery` with `fresh` and reconciliation; `publishProgress`; restoring the return model in `finally`.
- **Cautions:** the round-0 keys and prompt must stay byte-identical for existing runs.

### Approval route

- **Location:** `apps/server/src/app.ts:316-337`
- **Relevance:** the template for the new grant route.
- **Key patterns:** `ensureActive`, `parseBody(...strict())`, error-to-`ApiError` mapping, returning `{ run }`.

### Approve and stop in the UI

- **Location:** `apps/web/src/ui/RunView.tsx:283-293`, `:329-335`; `apps/web/src/api.ts:58-68`
- **Relevance:** the submit, refetch and merge flow for the Add passes button.

### Task rows

- **Location:** `apps/web/src/ui/RunView.tsx:1186-1196`; `apps/web/src/ui/App.module.css:224-226`
- **Relevance:** where the label and grant control go.

### Fake runtime

- **Location:** `apps/server/src/runtime/fake.ts:301-310`; `README.md` Fake runtime section
- **Relevance:** the scripted `readShipProgress` that gets the opt-in exhausted mode.

## Supporting Context

- `apps/server/src/t3/index.ts:263-274`, `:1274-1297` — the progress parser and file location (`<git-dir>/three-pass-progress.md`).
- `apps/server/src/t3/index.test.ts:53-68` — the parser test whose `pass 4 of 3` case changes.
- `packages/contracts/src/index.ts:111-122`, `:218-222` — the task progress schema and event.
- `packages/engine/src/project.ts` — the projection that moves the run status.
- `apps/server/src/db/store.ts:113`, `:143-151` — the run status is stored from the projection; `incompleteRuns` resumes `running` runs.
- `~/.codex/skills/three-pass-orchestrator/SKILL.md:14,26,34,42-44` — the pass-budget rules being changed.
- `~/.claude_work/skills/ship-plan/SKILL.md` — how the relay swaps models and waits, which the grant round reuses.
