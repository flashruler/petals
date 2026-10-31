# Review Documents — Verification

## Task 6 integration fixture

`e2e/server.test.mjs` starts the actual HTTP server with `PETALS_RUNTIME=fake`
and `PETALS_FAKE_REVIEW_DOCUMENTS=1`, using a temporary SQLite database. The
document fixture is opt-in; default fake replies stay summary-only for
existing callers. Its single full-workflow scenario verifies:

- Study completes with its legacy summary-only result and creates no document.
- The spec stage captures an outline and a full spec as separate documents.
- A change request with the explicit comment `[fixture: oversized-review]`
  returns a valid verdict with more than 256 KiB of Markdown. The latest
  output is rejected, and its unavailable state survives the API projection.
- An older spec token cannot approve while that rejected output is current;
  the 409 leaves the event log unchanged. A tokenless request for changes
  remains usable and produces a third, full spec revision.
- The revised Markdown is available through the document content API and
  survives stopping and restarting the server against the same temporary DB.
- Approving with the prior spec identity returns 409 and leaves the run event
  log unchanged; approving the current identity advances through Ship and
  completes the run.
- The revised fixture includes GFM, a long body, a raw script-tag string, and
  a JavaScript URL example for the browser rendering check.

The test uses only its `mkdtemp` directory and dynamically allocated API port.
It does not connect to T3 or open the default Petals database.

## Isolated Opus runtime launch and seed steps

The browser walkthrough should use a disposable fake run and the custom
proxy described in `baseline.md` (temporary API port 4199, Vite port 5199).
These commands leave the real database and existing services untouched.
Run them from the repository root in separate terminals:

```sh
TASK_DIR="$(mktemp -d /tmp/petals-review-documents-opus.XXXXXX)"
echo "$TASK_DIR"
```

Terminal 1, launch the API in the foreground with a new database inside
that directory:

```sh
TASK_DIR="/tmp/petals-review-documents-opus.REPLACE_WITH_SUFFIX"
cd apps/server
PETALS_RUNTIME=fake PETALS_FAKE_REVIEW_DOCUMENTS=1 PETALS_DB="$TASK_DIR/petals.sqlite" PORT=4199 pnpm exec tsx src/main.ts
```

Terminal 2, save a temporary Vite config and launch Vite in the foreground.
Replace the suffix with the path printed by `mktemp`; the absolute paths
below are this worktree's paths.

```sh
TASK_DIR="/tmp/petals-review-documents-opus.REPLACE_WITH_SUFFIX"
cat > "$TASK_DIR/vite.config.mjs" <<'EOF'
import react from "/Users/jaybuens/.t3/worktrees/petals/feat-petals-57ee4357/apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
export default {
  root: "/Users/jaybuens/.t3/worktrees/petals/feat-petals-57ee4357/apps/web",
  plugins: [react()],
  server: {
    port: 5199,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:4199" },
  },
};
EOF
cd apps/web
pnpm exec vite --config "$TASK_DIR/vite.config.mjs"
```

In a third terminal, seed exactly one deterministic run through the fake API:

```sh
TASK_DIR="/tmp/petals-review-documents-opus.REPLACE_WITH_SUFFIX"
curl -sS http://127.0.0.1:4199/api/issues \
  -H 'content-type: application/json' \
  -d '{"title":"Review documents runtime fixture","body":"Review the complete proposal and its revision.","projectId":"fake-project"}' \
  | tee "$TASK_DIR/seed.json"
RUN_ID="$(node -e 'let s=""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => console.log(JSON.parse(s).run.id));' < "$TASK_DIR/seed.json")"
echo "$RUN_ID"
```

Open `http://localhost:5199`, select the new run, and exercise the approval
flow. The outline appears first, followed by the full spec. At the spec
approval, save the pending document identity before requesting changes:

```sh
curl -sS "http://127.0.0.1:4199/api/runs/$RUN_ID/review-documents" \
  > "$TASK_DIR/first-spec.json"
STALE_TOKEN="$(node -e 'let s=""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => console.log(JSON.stringify(JSON.parse(s).pendingApproval.document)));' < "$TASK_DIR/first-spec.json")"
```

In the UI, request changes with this exact comment: `[fixture: oversized-review]`.
The opt-in fake workflow now returns an oversized reply with a valid Petals
verdict. Confirm the current document is reported unavailable. Before
requesting further changes, save the run event list and submit the saved,
older identity; expect HTTP 409 and no workflow advance:

```sh
curl -sS "http://127.0.0.1:4199/api/runs/$RUN_ID" \
  > "$TASK_DIR/before-stale.json"
curl -sS -o "$TASK_DIR/stale-response.json" -w '%{http_code}\n' \
  -X POST "http://127.0.0.1:4199/api/runs/$RUN_ID/approvals/approve-spec" \
  -H 'content-type: application/json' \
  -d "{\"decision\":\"approve\",\"comment\":\"Stale runtime check\",\"reviewedDocument\":$STALE_TOKEN}"
cat "$TASK_DIR/stale-response.json"
curl -sS "http://127.0.0.1:4199/api/runs/$RUN_ID" \
  > "$TASK_DIR/after-stale.json"
node -e 'const fs = require("node:fs"); const before = JSON.parse(fs.readFileSync(process.argv[1])); const after = JSON.parse(fs.readFileSync(process.argv[2])); if (JSON.stringify(before.events) !== JSON.stringify(after.events)) process.exit(1); console.log("run events unchanged");' \
  "$TASK_DIR/before-stale.json" "$TASK_DIR/after-stale.json"
```

Next use Request Changes again in the UI with a normal comment such as
`Recover after oversized fixture`. This request does not need a document
token and produces a complete revision. Confirm it appears in Petals; review
and approve that current revision. Repeat the safety, keyboard, and scroll
checks after the pending Task 5 renderer fix. Stop the temporary Vite and API
processes with Ctrl-C in their terminals. Keep or remove the temporary
directory after the runtime evidence is recorded.

## Automated checks

Results from the recorded project checks:

| Check | Command | Result |
| --- | --- | --- |
| Task6 focused E2E | `pnpm exec vitest run --config e2e/vitest.config.mjs` | Pass: 1 test file, 1 test (pass 2). |
| Server tests | `pnpm --filter @petals/server test` | Pass: 60 passed, 1 live-T3 skip (pass 2). |
| Full tests | `pnpm test` | Pass 1: contracts 12, engine 41, web 24, server 60, E2E 1; 138 passed, 1 skipped. Pass 2 full suite pending concurrent Task 5 changes settling. |
| Server type check | `pnpm --filter @petals/server typecheck` | Pass (pass 2). |
| Type check | `pnpm typecheck` | Pass 1; pass 2 full check pending concurrent Task 5 changes settling. |
| Server lint | `pnpm --filter @petals/server lint` | Pass (pass 2). |
| E2E lint | `pnpm exec oxlint e2e` | Pass (pass 2). |
| Lint | `pnpm lint` | Pass 1; pass 2 full check pending concurrent Task 5 changes settling. |
| Web production build | `pnpm --filter @petals/web build` | Pass 1; 510.01 kB minified JS chunk produces a >500 kB advisory warning. Pass 2 build pending concurrent Task 5 changes settling. |
| Diff whitespace check | `git diff --check` | Pass (pass 2). |

Checks ran in this feature worktree on Node `v22.23.2` and pnpm `10.28.0`.
Baseline at `eae8d1a26fc386c9c8555113cf283c150c4ffa89` passed the same
commands. Its test counts were contracts 8, engine 38, web 18, server 55,
and HTTP E2E 1, with one live-T3 test skipped unless `PETALS_LIVE_T3` is set.
The pass 1 full run passed 18 more tests than baseline and retained the same
intentional live-T3 skip. The 510.01 kB web chunk warning is a new advisory
associated with the Task 5 pass 2 Markdown renderer integration; it does not
fail the build. A final full suite and build will be recorded after concurrent
Task 5 changes settle.

## Opus browser runtime verification

Opus ran the browser workflow with a disposable database, temporary API on
4199, and temporary UI on 5199. Both services were stopped afterward; no real
database or service was touched. Screenshots are in
`/tmp/petals-rv-tools/shots`. These runtime results are separate from
automated unit and HTTP E2E results.

| Runtime check | Status |
| --- | --- |
| Full spec beside approval controls | PASS |
| Select multiple documents and verify title, stage, revision | PASS |
| Refresh the run and confirm documents remain available | PASS |
| Request changes, reject stale approval, approve current revision | PASS |
| Loading, no-document, unavailable, API-error, and retry states | PARTIAL: loading, no-document, API-error, and retry passed; rejected-document state was not verified. Recheck with the new fixture steps above. |
| Safe Markdown rendering of script and unsafe URL examples | FAIL: unsafe link rendered with an empty `href`. Task 5 security fix is in progress; recheck and updated security screenshots are pending. |
| Keyboard navigation and narrow viewport behavior | PASS |


## Final verification — supersedes the initial pending and failed results

All implementation and review work is complete. The initial browser failures
and missing rejected-document walkthrough above are retained as history;
the final results below supersede them.

### Automated checks

Final Luna review accepted Task 5 after pass 3. The full project suite passed
140 tests with one skipped live-T3 test (the same PETALS_LIVE_T3 skip as the
baseline). Type checking, lint, web production build, and git diff --check
passed. The web build has a non-failing 510.97 kB minified / 153.53 kB gzip
chunk-size advisory. No new failing checks remain.

### Final Opus browser checks

All seven checks passed against the final working tree in headless Chrome:

1. Complete spec readable to its final sentence beside approval controls.
2. Document selection updates title, stage, revision, and approval gating.
3. Documents persist across browser reload and API restart on the same DB.
4. Requested changes produce a revision; stale and missing tokens receive
   409 without event-log changes; refreshed current approval succeeds.
5. Loading, list/content errors, retry, summary-only legacy approval,
   oversized rejection, blocked old approvals, and recovery all work.
6. Unsafe links are non-actionable text, images render as omitted-alt text,
   raw active HTML is absent, draft comments survive attempted unsafe clicks,
   and no requests leave the app. Safe HTTPS/mailto links remain actionable.
7. Keyboard selection and document scrolling work on desktop and at
   390 x 844; approval is reachable and the document layout does not overflow.

The verifier used /tmp/petals-rv-final.bXp0DG with a fresh isolated SQLite DB,
API port 4199 and Vite port 5199. All temporary services and browsers were
closed. Existing services on 4000/5173 and the real ~/.petals DB were untouched.
Synthetic unsafe content was supplied through browser route interception;
rejected-document recovery used the real opt-in oversized fixture.

Evidence screenshots: /tmp/petals-rv-tools/shots-final/.
Examples: check1-spec-beside-approval.png,
check4-A-stale-409-guidance.png, check6-unsafe-links-plain-text.png,
and check6-images-alt-text-only.png.

Replay request counts were bounded: two list requests on initial load
(initial fetch plus merged replay refresh), then one list/content request
per changes-request burst. Failed lists did not retry endlessly.

### Final reviews and pass budgets

- Task 1 — Save Spec Documentation: accepted, 1 implementation pass.
- Task 2 — Baseline and Reproduce: accepted, 3 implementation passes.
- Task 3 — Capture Review Documents: accepted, 3 implementation passes.
- Task 4 — Serve Documents and Bind Approvals: accepted, 1 implementation pass.
- Task 5 — Display the Document Side Tab: accepted, 3 implementation passes.
- Task 6 — Verify Review and Revision Behavior: accepted, 2 implementation passes.

Opus holistic review's parser regression was fixed and its final integrated
review accepted the remediated code. Opus security recheck reported
RESOLVED/CLEAN after image rendering was disabled. The final Opus runtime
recheck passed all seven scenarios. No material unresolved findings remain.

Low-priority observations remain: stale approval requires selecting the
already-selected current revision again (the message explains this), safe
links navigate in the same tab, and the rejected-output explanation appears
in the approval card while historical documents remain available. No further
changes were made after final review.

### Limits

The live-T3 automated test was skipped. Final browser revisions used isolated
fake-runtime fixtures; the spec prompt explicitly requests complete revised
proposals. Capture applies to new stage outputs; historical runs without
captured document events retain their existing summary-only behavior.
