# Orchestrator Model Selector and Media Attachments — Shaping Notes

## Scope

Let the user choose the model that runs study and spec, and stop it defaulting to Codex `gpt-6.1-sol`. Let the user attach images and files to an issue so the agent sees them from its first turn.

## Decisions

- One selector covers study and spec, because both run in one T3 thread (`packages/engine/src/index.ts:469-480`).
- Default when nothing is chosen: Claude Opus 5.5 (`claude-opus-5-5`) on the instance returned by `~/.claude_work/skills/ship-plan/pick-account.sh claude`, which is the picker Ship's return already uses (`index.ts:1076`).
- The engine always passes an explicit `modelSelection` to `launchRun`. The T3 runtime no longer has any fallback, so neither the T3 project's default model nor the provider order is consulted.
- Codex appears in the selector only as an explicit choice.
- Attachments are sent with `t3_thread_launch` (its schema accepts up to 8 `attachments`). Spec sees them because it shares the thread.
- File bytes go browser → Petals server → T3 upload URL. Petals stores only metadata in the issue JSON.
- Limits: 8 files; 10 MB per image; 50 MB per other file (T3's limits); 100 MB per request.
- `POST /api/issues` accepts multipart and keeps JSON for existing callers.
- Any upload failure stops the request before a run is created.

## Open Questions

- How T3 authenticates the upload POST to `relativeUrl` (the bearer or MCP session headers). This is resolved by the check at the start of Task 4.
- Whether a prepared upload expires before use. Petals launches right after create, so this is low risk; record it if the Task 4 check finds a TTL.

## Context

- **Visuals:** User screenshot of the current intake form (`/Users/jaybuens/.t3/userdata/attachments/fefd7298-7908-4f44-9143-09441dfdd5d3-b17a9670-2c71-4960-8cd5-6d794d8479bf.png`). Not copied.
- **References:** `apps/server/src/t3/index.ts:678-752`, `apps/web/src/ui/NewIssue.tsx`, `apps/server/src/app.ts:73-128`, `packages/engine/src/pipelines/flow.ts:3-8`.
- **Study findings:** Study and spec share one thread, launched with `modelForLaunch`. That uses the project's default model, which the petals project does not have (`docs/t3-capabilities.md:1173`); otherwise it uses the first provider listed by `orchestrator_capabilities`, live `codex` / `gpt-6.1-sol` (`t3/index.ts:678-696`). Only Ship and its return call `configureModel` (`engine/src/index.ts:994`, `:1080`). The intake path is text only (`contracts/src/index.ts:55-62`, `:229-233`; `t3/index.ts:741-752`, `:882-888`). T3 offers `t3_attachment_prepare_upload`, `t3_thread_send_attachments`, and `attachments` on `t3_thread_launch`.
- **Product alignment:** MVP scope in `specs/2026-10-30-1028-petals-mvp/plan.md` treats manual intake as the first `IssueSource`. It never scoped attachments or the study/spec model.

## Standards Applied

- `packages/contracts` zod schemas with `.strict()` at the server boundary — this is the existing validation pattern.
- `apps/web` CSS Modules (`App.module.css`) — the existing form styles.
- `package.json` scripts `typecheck`, `lint` and `test` — the validation commands.
