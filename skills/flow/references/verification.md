# Flow Verification Standards

A passing build or typecheck alone does not prove a change works. Every behavioral change requires direct evidence against actual artifacts (`$prove`), downstream consumer verification for shared behavior (`$blast-radius`), and live consumer & adversarial runtime validation (`$validate`) whenever a runnable surface is affected.

## Baseline and reproduction

- Capture baseline results on unchanged production code before production edits when behavior changes.
- **Bug fix:** Reproduce the reported symptom on unchanged code. A setup failure cannot prove the symptom.
- **Feature:** Record the current missing behavior or gap.
- **Refactor:** Characterize existing observable behavior to preserve.
- Write reproduction tests in the permanent suite that owns the behavior, named for the behavior. A reproduction that crosses modules goes in a permanent integration suite. Use a temporary harness only when the plan names the permanent suite each case will end up in.
- Keep original baseline evidence across retries. An expected reproduction failure is acceptable only until its designated fix step turns it green; distinguish it from new regressions.

## Evidence matrix (`$prove`)

| Change type | Required observable evidence |
| --- | --- |
| API / backend endpoint | Real request/response and verified persisted state |
| UI / frontend change | Rendered state and exercised user interaction (via `preview_*` / `device_*` when requested, or real component/DOM test) |
| Bug fix | Failing reproduction before the fix; passing verification after |
| Database / schema migration | Verified existing records and migrated records |
| Refactor | Preserved observable behavior across before/after characterization checks |
| Performance change | Comparable before/after measurements on the same workload |
| Config / CLI / tooling | Real invocation showing expected exit code, output and side effects |

## Downstream verification (`$blast-radius`)

For changes touching shared contracts, hooks, state stores, persistence, auth or common utilities:
1. Trace consumers beyond direct callers (persisted records, background retries, caches, sibling screens, serialization boundaries).
2. Identify the most consequential assumptions those consumers rely on.
3. Exercise the relevant downstream workflows through real execution or targeted integration tests.
4. Report observed results AND explicitly list any unverified paths. A list of callers alone does not establish safety.

## Live consumer validation (`$validate`)

After integrated `$prove` and `$blast-radius` checks pass (and before freezing edits for `$council`), follow `~/.codex/skills/validate/SKILL.md` and [validation.md](validation.md):
1. Detect what actually needs to be launched for the repository and diff (required local backend/cloud simulators plus only the affected consumer surfaces: iOS Simulator, Android Emulator, web frontend, desktop, API, or CLI).
2. Fan out independent `validator` subagents (each on its own simulator/emulator or browser tab) to exercise the fix like a real consumer and actively try to break it.
3. Tear down all spawned services cleanly and surface any unverified platforms explicitly.

## Test cleanup

Runs after `$validate` and before edits freeze for `$council`, in every profile. It covers only test cases and helpers this run added or changed: the diff against the ledger's starting `HEAD` plus untracked files, minus pre-existing edits. Usually there is nothing to do; record `Test cleanup: none needed` in the ledger and move on.

1. **Find candidates:** temporary reproduction harnesses, duplicate cases, names or comments that cite the workflow (`repro`, `Task 4`, `Round 2`), unused mocks and helpers, and assertions on private implementation details.
2. **Prove parity before deleting a test.** In the ledger, map every assertion in it to a permanent one: `candidate path:line | permanent path:line | why equivalent`. A similar title is not parity. Neither is a permanent test that mocks a module the candidate ran for real. On any gap or doubt, move the assertion into the permanent suite first or keep the test.
3. **Protect high-value coverage.** Race, cross-module integration and bug regression tests may be moved or renamed, but deleted only when a permanent test exercises the same interleaving, module boundary or bug. Rewrite brittle assertions to check observable behavior; do not just drop them.
4. **Keep deletions recoverable.** Copy a test file that was never committed next to the ledger before deleting it.
5. **Re-verify.** Re-run every affected suite, typecheck and lint, and confirm the moved cases actually ran.

## Independence

Assign behavioral verification to `verifier` resolved via `route.mjs` with `--exclude-family <implementerFamily>` so `$prove` / `$blast-radius` are independent of the model family that wrote the code. Assign live runtime validation to `validator` via `route.mjs --role validator` as a fresh read-only QA subagent. Missing required evidence blocks approval.
