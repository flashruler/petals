# Standards for Orchestrator Model Selector and Media Attachments

## Mandatory Repository Instructions

No `CLAUDE.md`, `AGENTS.md`, or `agent-os/` exists in this repository. Nothing mandatory applies beyond the constraints in `plan.md`.

## Confirmed Standards and Conventions

### `package.json`

- ESM (`"type": "module"`), Node >= 22.13.
- Root scripts: `pnpm typecheck`, `pnpm lint` (oxlint, including `e2e`), `pnpm test` (each workspace's vitest run plus `e2e/vitest.config.mjs`).

### `packages/contracts/src/index.ts`

- Every API and event shape is a zod schema exported from contracts. The web client parses every response with its schema (`apps/web/src/api.ts:14-27`).

### `apps/server/src/app.ts`

- Request bodies are parsed with `schema.strict()` through `parseBody` (`app.ts:280-297`). Invalid input returns 400 with a short message.
- Local-only host and origin checks run on every route (`app.ts:59-71`).
- Upstream T3 failures map to 502 with a generic message (`app.ts:73-82`).

### `packages/engine/src/index.ts`

- Untrusted issue text goes into prompts only through `render()` / `neutralizeData()` (`:1696-1707`).
- Runtime selection of Codex or Claude accounts goes through `runtime.pickInstance(kind, picker)` (`:980`, `:1076`).

### `apps/web/src/ui/*`

- React function components, CSS Modules, labelled form controls, and errors shown with `role="alert"` (`NewIssue.tsx:48-59`).

## Recommended Implementation Patterns

- Reuse `hono/body-limit` and the platform `FormData`/`File`. Add no dependencies.
- Keep new issue fields optional so stored events still parse.
