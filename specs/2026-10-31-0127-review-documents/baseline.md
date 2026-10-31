# Baseline — Review Documents

## Status

Task 2 baseline and runtime check 1 are recorded and ready for acceptance
review. The original missing-document behavior was observed in the shared
browser by the Opus verifier. The verified application source is now
fast-forwarded into this feature worktree at the same commit as `main`.

## Source and Git state

- Application source root for subsequent tasks:
  `/Users/jaybuens/.t3/worktrees/petals/feat-petals-57ee4357`.
- This is branch `feat/petals-57ee4357` at integrated SHA
  `eae8d1a26fc386c9c8555113cf283c150c4ffa89`. Before integration it was at
  the approved start SHA `06731cb86c754a52532d9deea5eef4cdb6ab9e04`.
- Verified `main` remained at
  `eae8d1a26fc386c9c8555113cf283c150c4ffa89`; the feature start commit was
  an ancestor, and `git merge --ff-only main` fast-forwarded only the local
  feature branch. No protected branch was changed.
- Before merging, the six saved spec files were untracked and none of their
  paths existed in `main`'s tree. They remain present and untracked after the
  merge. No user files were overwritten.
- The app source in this feature worktree is the verified `main` tree at
  that same SHA. The separate `/Users/jaybuens/dev/petals` main worktree was
  inspected earlier and was clean; no source files were changed there.
- No `AGENTS.md` or `CLAUDE.md` was found under the application root or its
  parent directories.

## Verified spec-stage path and content gap

- `packages/engine/src/pipelines/flow.ts` defines the `spec` stage and its
  `spec-turn` action. Its prompt delegates spec production to
  `~/.claude_work/skills/spec/SKILL.md` and asks for a Petals verdict at
  approval points.
- `apps/server/src/t3/index.ts` reads the complete assistant-message text
  for the exact T3 run and returns the last assistant message as `replyText`.
- `packages/engine/src/index.ts` passes that text to `parsePetalsBlock` and
  appends only the verdict's status, summary, and optional question as run
  events. The original text is not persisted or exposed by the current API.
- `apps/server/src/runtime/fake.ts` emits only short scripted summaries such
  as “Spec is ready.” It cannot reproduce a full proposed spec.
- Opus verified that the full draft is in the final assistant message of
  `spec-turn` turn 2, which the adapter returns as `replyText`. The external
  spec skill writes no files. This gives a content source without reading
  agent-supplied filesystem paths.

## Baseline commands and results

Commands were first run from `/Users/jaybuens/dev/petals` at commit
`eae8d1a26fc386c9c8555113cf283c150c4ffa89` using Node `v26.7.0` and pnpm
`10.28.0`. After integration, they were rerun from the feature worktree at
the identical commit using Node `v22.23.2` and pnpm `10.28.0`:

| Check | Command | Result |
| --- | --- | --- |
| Tests | `pnpm test` | Pass in both worktrees. Contracts: 8 passed; engine: 38 passed; web: 18 passed; server: 55 passed, 1 skipped; HTTP E2E: 1 passed. The skipped live-T3 test is guarded by `PETALS_LIVE_T3`. |
| Type check | `pnpm typecheck` | Pass in both worktrees across contracts, engine, server, and web. |
| Lint | `pnpm lint` | Pass in both worktrees, including `oxlint e2e`. |
| Build | `pnpm --filter @petals/web build` | Pass in both worktrees; TypeScript and Vite production build completed. The root has no aggregate build script and the server has no separate build script. |
| Feature-worktree dependencies | `pnpm install --frozen-lockfile` | Pass; lockfile unchanged. pnpm warned that `better-sqlite3` and `esbuild` build scripts were ignored, but all checks passed without changing repository configuration. |
| Initial launch smoke | `PETALS_RUNTIME=fake PETALS_DB=/tmp/petals-task2-06731c.sqlite pnpm dev` | Could not bind defaults: port 5173 was occupied and Vite selected 5174; server exited with `EADDRINUSE` on 127.0.0.1:4000. Existing listeners were left untouched. Opus later completed runtime check 1 using temporary ports 4199/5199 and stopped those services. |

The documented fake-mode launch is `PETALS_RUNTIME=fake pnpm dev`; open
`http://localhost:5173`. Vite proxies `/api` to `127.0.0.1:4000`. The feature
worktree dependencies were installed from the frozen lockfile. A live T3 run
uses `pnpm dev` (default runtime) and requires the running T3 Code app and
its sign-in flow.

## Runtime reproduction

The Opus verifier reproduced the missing full spec beside approvals using a
rewound temporary copy of the real database. The observed Petals run was
`run57ee4357` at event sequence 20. The full draft was confirmed in the final
assistant message of `spec-turn` turn 2 (`replyText`); the external skill
writes no files. Screenshot: `/tmp/petals-repro-check1/check1-spec-approval.png`.
I inspected this screenshot: it shows the current stage cards and the
“Review required” approval card with summary text, without the full document
or a document side tab.

The verifier used temporary ports 4199/5199 and stopped the services. The
production database and services were untouched. This is one observed
spec-turn/approval; no revised-spec turn was observed, so the evidence does
not establish revision behavior.

I attempted to read the Opus verifier and reviewer threads with
`t3_thread_read`, but both returned `thread_not_found` / “no longer
available.” The detailed run and output-origin facts above were supplied in
the task instructions; the screenshot itself was available and inspected.

## Remaining gate

The source, output origin, baseline, and original runtime symptom are now
recorded. One revised-spec turn remains outside Task 2's single observed
runtime check and must be exercised in the later revision-behavior tasks.

## Reproduction launch details (Task 2 execution addendum)

The successful check used the untouched application at
`/Users/jaybuens/dev/petals`, with temporary files only:

1. SQLite `.backup` copied `~/.petals/petals.sqlite` to
   `/tmp/petals-repro-check1/petals.sqlite`. Only the copy was rewound to
   event sequence 20 for run `57ee4357-911a-459e-809c-0b399fa46a64`.
2. From `/Users/jaybuens/dev/petals/apps/server`, launch:
   `PETALS_RUNTIME=fake PETALS_DB=/tmp/petals-repro-check1/petals.sqlite PORT=4199 pnpm exec tsx src/main.ts`.
3. `/tmp/petals-repro-check1/vite.config.mjs` contained:

   ```javascript
   import react from "/Users/jaybuens/dev/petals/apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
   export default {
     root: "/Users/jaybuens/dev/petals/apps/web",
     plugins: [react()],
     server: {
       port: 5199,
       strictPort: true,
       proxy: { "/api": "http://127.0.0.1:4199" }
     }
   };
   ```

4. From `/Users/jaybuens/dev/petals/apps/web`, launch:
   `pnpm exec vite --config /tmp/petals-repro-check1/vite.config.mjs`.
   Open `http://localhost:5199`; requests under `/api` reach port 4199,
   avoiding the tracked Vite configuration's port-4000 proxy.
5. The verifier observed the recorded approval screen without submitting
   actions. T3 was never invoked. Both temporary services were stopped.

For verification of this feature branch, use the feature-worktree paths in
an equivalent temporary Vite config and a fresh isolated database copy.
Never point a verification instance at the production database. The shared
preview page loaded, but snapshots timed out; the verifier captured the
screenshot with headless Chrome. This limits the evidence to that captured
baseline screen, not future revision behavior.
