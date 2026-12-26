# Flow Verification Standards

A passing build or typecheck alone does not prove a change works. Every behavioral change requires direct evidence against actual artifacts (`$prove`), downstream consumer verification for shared behavior (`$blast-radius`), and live consumer & adversarial runtime validation (`$validate`) whenever a runnable surface is affected.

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

## Live consumer validation (`$validate`)

After integrated `$prove` and `$blast-radius` checks pass (and before freezing edits for `$council`), follow `~/.codex/skills/validate/SKILL.md` and [validation.md](validation.md):
1. Detect what actually needs to be launched for the repository and diff (required local backend/cloud simulators plus only the affected consumer surfaces: iOS Simulator, Android Emulator, web frontend, desktop, API, or CLI).
2. Fan out independent `validator` subagents (each on its own simulator/emulator or browser tab) to exercise the fix like a real consumer and actively try to break it.
3. Tear down all spawned services cleanly and surface any unverified platforms explicitly.

## Independence

Assign behavioral verification to `verifier` resolved via `route.mjs` with `--exclude-family <implementerFamily>` so `$prove` / `$blast-radius` are independent of the model family that wrote the code. Assign live runtime validation to `validator` via `route.mjs --role validator` as a fresh read-only QA subagent. Missing required evidence blocks approval.
