# Flow Verification Standards

A passing build or typecheck alone does not prove a change works. Every behavioral change requires direct evidence against actual artifacts (`$prove`) and, for shared behavior, verification of downstream consumers (`$blast-radius`).

## Baseline and reproduction

- Capture baseline results on unchanged production code before production edits when behavior changes.
- **Bug fix:** Reproduce the reported symptom on unchanged code. A setup failure cannot prove the symptom.
- **Feature:** Record the current missing behavior or gap.
- **Refactor:** Characterize existing observable behavior to preserve.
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

## Independence

Assign behavioral verification to the `verifier` step resolved via `route.mjs` with `--exclude-family <implementerFamily>` so verification is independent of the model family that wrote the code. Missing required evidence blocks approval.
