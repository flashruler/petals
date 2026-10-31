# References for Orchestrator Model Selector and Media Attachments

## Similar Implementations

### Ship model relay

- **Location:** `packages/engine/src/index.ts:975-1000`, `:1060-1090`; `packages/engine/src/pipelines/flow.ts:3-8`
- **Relevance:** Existing pattern for choosing an account with `pickInstance` and a model from the pipeline config.
- **Key patterns:** `{ instanceId: await runtime.pickInstance(kind, picker), model: config.X }`.
- **Cautions:** Ship switches models on an existing thread with `configureModel`. The launch selection here is passed at thread creation instead.

### Project list endpoint and dropdown

- **Location:** `apps/server/src/app.ts:73-82`; `apps/web/src/api.ts:31`; `apps/web/src/ui/NewIssue.tsx:13-19`, `:55-58`
- **Relevance:** Same shape as the new models endpoint and select.
- **Key patterns:** a runtime list method, a 502 on failure, an effect with an `active` guard, a disabled placeholder option.

### T3 launch call

- **Location:** `apps/server/src/t3/index.ts:715-760`
- **Relevance:** Where `modelSelection` and `attachments` go.
- **Cautions:** The `modelForLaunch` fallback (`:678-696`) is the cause of launches on Sol, and is deleted.

## Supporting Context

- The `t3_thread_launch` tool schema accepts `attachments[]` (max 8; `{ type: image|file, id, name, mimeType, sizeBytes }`).
- The `t3_attachment_prepare_upload` tool schema says: "POST the file's exact bytes to `relativeUrl` on this MCP server's HTTP origin". Images up to 10 MB, files up to 50 MB.
- `t3_thread_send_attachments` is the same attachment shape for later turns. It is not used here.
- `/tmp/t3research/t3code/docs/user/composer.md`, `docs/internals/composer-context-references.md` — T3's own upload flow, for the auth check in Task 4.
- `docs/t3-capabilities.md:1173` — the petals project has no default model.
- `apps/server/src/t3/index.test.ts:203-217`, `:369` — the test that locks in launch on Codex today.
