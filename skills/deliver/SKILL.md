---
name: deliver
description: Prepare a branch for merge, open or update a pull request, monitor CI, and resolve review feedback with explicit autonomy boundaries (full-stop by default; full-send only when explicitly authorized) when the user invokes $deliver.
---

# Deliver

Read and follow `~/.codex/skills/flow/ROUTING.md` and `~/.codex/skills/flow/references/review.md`. Follow T3 Code's pull request linking and watching rules (`pull_request_*`, `link_pull_request`, `watch_pull_request`, `ci_logs`, `ci_rerun`, `unwatch_pull_request`).

## Explicit autonomy modes

Never assume merge authorization. Select the mode strictly from what the user asked:

| Mode | Trigger | Allowed actions | Stops at |
| --- | --- | --- | --- |
| **`full-stop` (default)** | `$deliver`, `$deliver prepare`, `$deliver full-stop`, or unspecified | Push branch, create/update PR, link PR, monitor CI, triage & fix CI/review issues within approved scope | Green CI + resolved comments — **NEVER merges** |
| **`full-send` (explicit only)** | User explicitly asks for `$deliver full-send` or explicitly authorizes merging | Everything in `full-stop`, plus merge once all required checks, reviews, and policies pass | Merged PR (only if green & approved) |

If `$council` has not approved the current state (or edits occurred after approval), warn the user before pushing or offer to run `$council` first.

## Protocol

1. **Preflight check.**
   - Verify current branch is a named feature/fix/chore branch (never push directly to `main`, `master`, `prod`, `production`, `uat`, `staging`, or `dev`).
   - Check `git status`, `git diff`, and `git log` against the base branch. Confirm no stray scratch files, debug logs, secrets, or local planning/spec artifacts (`specs/`, `agent-os/specs/`, `ship-plan-progress.md`, `baseline.md`, `verification.md`) are staged unless the repo already tracks them or the user explicitly asks to commit them.
   - Ensure required local verification (`$prove` / test suite) passes on `HEAD`.
2. **Create or update PR.**
   - Push the branch cleanly (no force-push unless the user explicitly approves or it's an unshared rebase they asked for).
   - Use T3 `pull_request_create` (or `gh` only if T3 PR tools are absent or user requests it), and call `link_pull_request` with the full PR URL if created/updated outside `pull_request_create`.
   - Write a reviewer-grade PR description built from the actual `git diff`, ledger, and observed verification outputs (never a raw copy-paste of a high-level Owner's brief), using four sections in order:
     1. **`## Summary`** — 1–2 sentences naming concrete scope, IDs/requirements, and release/prerequisite context (including any release-target callout when applicable).
     2. **`## Changes`** — grouped under explicit `###` workstream/requirement subheadings (not one flat bullet list); every bullet names exact repo-relative file paths, key functions/hooks/types/components, behavioral invariants/guards, deletions, and preserved behavior (plus **`### Standards & Compatibility`** when applicable).
     3. **`## Verification`** — exact commands and pass/fail counts for owning/targeted suites, full test suite, typecheck/lint/build (separating pre-existing failures by `path:line` and base SHA), council decision summary, and live/`$validate`/E2E runs split into explicit **`Passed:`** and **`Not verified live:`** lines (including browser/platform limitations).
     4. **`## Follow-up notes (Out of scope for this PR)`** — concrete deferred technical items and known non-blocking caveats/risks.
3. **Monitor CI and review feedback (Babysit PR).**
   - Use `watch_pull_request` (`until: "checks"` in `full-stop`, `until: "merged"` in `full-send`) to wait reactively on checks and reviews—never `sleep`, poll loops, or `gh --watch`.
   - When CI fails, inspect logs with `ci_logs`. Optionally route the `mechanical` step via `route.mjs` to classify bulky CI logs into root causes vs flakes.
   - For flaky infrastructure failures, rerun with `ci_rerun` (max 2 reruns before reporting).
   - For genuine code/test failures or substantive review comments:
     - Make the smallest sufficient fix within scope (stop immediately if review changes start expanding PR scope meaningfully).
     - Re-run affected local verification (`$prove` / tests) after every fix, then push and resume watching.
     - Bound automated CI/review fix cycles to **3 rounds**; stop and report if still failing.
4. **Clean handback.**
   - Before handing back to the user, call `unwatch_pull_request` on any watched PR (unless the user explicitly asked to keep babysitting).
   - In `full-stop` (default): report PR URL, head SHA, CI status, resolved/open review threads, and ask for explicit merge confirmation.
   - In `full-send`: if any fix made during `$deliver` changed behavior (anything beyond formatting, lint, or test-only edits), get scoped `$council` Round 2 approval or explicit user confirmation before merging. Merge only when all required checks and reviews are green and no blocking comments remain, then report the merge commit/status.
