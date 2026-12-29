---
name: ship-plan
description: Execute an approved spec or implementation plan in T3 with config-driven task-routed implementation, up to three bounded rounds per step, independent behavioral verification, live consumer runtime validation and bounded final council approval. Use for $ship-plan or the execution phase of $flow.
---

# Ship plan

Read and follow:
- `~/.codex/skills/flow/ROUTING.md`
- `~/.codex/skills/flow/flow.config.json`
- `~/.codex/skills/flow/references/delegation.md`
- `~/.codex/skills/flow/references/verification.md`
- `~/.codex/skills/flow/references/validation.md`
- `~/.codex/skills/flow/references/review.md`

Keep orchestration fixed on `inheritedProviderInstanceId`. Never move the parent to chase quota. Preserve the routing mode (`auto`, `work-only`, `personal-only`), `single-provider` (`solo`) mode if active, `inheritedProviderInstanceId`, and complexity profile in every handoff.

Use the supplied plan, path, or latest approved draft in this conversation, plus user amendments. Ask only if the target is missing or ambiguous. Preserve the plan's steps, scope, dependencies, file ownership, and acceptance criteria. Earlier templates' hardcoded model names and pass limits are superseded by `flow.config.json` unless the user explicitly overrides them.

## Claude parent

Applies only when you are the top-level Claude thread in **multi-provider mode**. Codex and Gemini parents, any orchestrator child started by this section, and **any Claude parent running in `single-provider` (`solo`) mode (`$petals-solo` / `$petals solo` / `$flow solo`)** skip this section and run the rest of this skill directly.

1. Resolve the plan, check `orchestrator_capabilities`, and complete any required Git worktree setup in this thread. A worktree continuation must read this skill and retain the plan, complexity profile, routing mode, and user notes.
2. Resolve the orchestrator with `node ~/.codex/skills/flow/scripts/route.mjs <inheritedProviderInstanceId> <mode> --role orchestrator [--tier deep]` (`--tier deep` for the `critical` profile, or honor an explicit user override).
3. Start one `delegate_task` with `isolation: "shared"`, inherited permissions, and the exact `providerInstanceId`, `model`, and `options` returned. Supply the full approved draft or accessible path, complexity profile, routing mode, user notes, and relevant context. State that it is the orchestrator child and may delegate; instruct it to read this skill, run its routed T3 subagents, perform independent verification, live consumer validation (`$validate`), and bounded final `$council`, and report all named votes and the overall decision.
4. Leave execution, the progress ledger, step reviews, verification, and council to that child. Follow the returned `next` instruction and relay the result, including the full owner's brief. If the child pauses for a user decision (drift, council split, unavailable seat), relay the question and resume that same child with `t3_thread_send`; never start a duplicate orchestrator. Never launch a relay thread or switch this thread's model.

If nested delegation is unavailable or no route is returned, report the limitation and direct the user to run `$ship-plan` in a T3 thread using the configured orchestrator model. Do not implement locally or duplicate an active run.

## Start or resume

1. **Verify capabilities.** Call `orchestrator_capabilities` once per thread (or reuse it). Confirm the active parent and verify each routed `model` and `options` before dispatch. If `route.mjs` reports `needsRefresh: true` and `refreshed` is not already `true`, call `orchestrator_capabilities({ refresh: true })` and re-run `route.mjs` once. If a required step still has no authorized eligible route, identify it and pause. Never rotate accounts on healthy or running work or silently substitute models; for a child that dies on a provider error, follow "Runtime failure recovery" in `delegation.md`.
2. **Worktree safety (Git only).** Use a linked worktree on a named branch outside `master`, `main`, `prod`, `production`, `uat`, `staging`, and `dev`. Call `t3_worktree_status` first. From the main checkout, use `t3_worktree_handoff` last in the turn with a fresh `feat/`, `fix/`, or `chore/` branch, current local `HEAD` as `baseRef`, `startFromOrigin: false`, and a `continuationPrompt` preserving the routing mode, `single-provider` (`solo`) mode if active, `inheritedProviderInstanceId`, complexity profile, approved plan, and user notes, with instructions to verify the parent on resume, read `~/.codex/skills/ship-plan/SKILL.md`, and resume execution. Flag any required uncommitted inputs that would be left behind. Stop on an unsafe attached branch. Skip worktree setup outside Git.
3. **Progress ledger.** Record starting `HEAD` and pre-existing edits. Maintain a short ledger in the worktree's Git directory (`ship-plan-progress.md`); outside Git, save it in the spec directory (or a scratch path), never only in conversation. For multi-repo changes, track each repo's branch, starting `HEAD`, and diff separately. Track: plan identity, complexity profile, routing mode, `single-provider` (`solo`) mode if active, starting `HEAD`, baseline evidence, step, round, pending phase, dispatched task IDs + models/accounts, unapproved decisions and spec departures, review findings, verification outcomes, runtime validation outcomes (`$validate`), test cleanup result, and final council verdicts. Update on every dispatch and completion. Resume from the pending phase without duplicating active tasks or reusing another plan's approvals.
4. **Checkout drift check.** Before the first edit and on resume, compare the approved plan and study evidence against the actual checkout. If an outcome already exists, verify and report without manufacturing churn. Adapt incidental path changes; pause only affected work if a changed premise invalidates scope, safety, or acceptance criteria. Recheck affected results after outside changes and invalidate stale approvals.

## Per-task model routing

Before every delegation or parallel batch, resolve the exact model and provider via `route.mjs <parent> <mode> --role <step_key> [--exclude-family <family>]` (or `--single-provider` without `--exclude-family` in `solo` mode). All model assignments come exclusively from `steps` in `flow.config.json`:

| Task / purpose | Step key (`flow.config.json`) |
| --- | --- |
| `mechanical` (spec save, docs, renames, config) | `implementer_mechanical` |
| `routine` (straightforward fixes, tests, fixtures) | `implementer_routine` |
| `scoped` (well-defined components, migrations) | `implementer_scoped` |
| `complex` (business logic, multi-file refactors) | `implementer_complex` |
| `critical` (auth, migrations, high-risk architecture) | `implementer_critical` |
| Independent step review | `step_reviewer` (`--exclude-family <implementerFamily>`) |
| Independent behavioral verification | `verifier` (`--exclude-family <implementerFamily>`) |
| Live consumer validation | `validator` |
| Unresolved disagreement / stuck escalation | `escalation` (`strictNoFallback: true`) |

**Independence rule:** In multi-provider mode, a model family that implemented a step **cannot** supply that step's independent `step_reviewer` or `verifier` approval—pass `--exclude-family <implementerFamily>` to `route.mjs`. In `single-provider` (`solo`) mode, pass `--single-provider` and omit `--exclude-family`; `step_reviewer` and `verifier` stay on the parent's family and achieve independence through fresh isolated subagent contexts with no implementation history, while final `$council` runs multi-provider. (`validator` runs as a fresh read-only QA subagent using its dedicated route in `flow.config.json`, plus `--single-provider` in `solo` mode.)

For trivial documentation/spec-saving tasks (e.g., Task 1 saving exact approved Markdown files), the orchestrator may either execute directly or route `implementer_mechanical` and verify the saved files directly.

## Up to three bounded rounds per step

Include documentation, baseline, and verification tasks when listed. Start only dependency-ready steps. Parallelize only independent tasks with disjoint file ownership and non-overlapping checks, never tasks that share lockfiles, codegen or build outputs, or dev-server ports; keep each step's rounds sequential.

For every implementation brief, embed the YAGNI & Subtraction rules from `~/.codex/skills/flow/references/review.md` and follow `~/.codex/skills/flow/references/delegation.md`.

1. **Round 1 — Implement.** Delegate implementation with step/round numbers, owned files, required checks, and approved acceptance criteria. Implement and verify the full step in Round 1, including edge cases. Require a compact handoff (changed files, checks and outcomes, decisions the spec did not settle, supporting evidence, uncertainties). A justified no-change result is valid—never manufacture churn.
2. **Independent step review + verification.** Once implementation completes and workspace edits are idle:
   - Dispatch `step_reviewer` (`role: "review"`, read-only, independent of implementer family) to inspect the actual workspace against acceptance criteria, regressions, and subtraction opportunities, returning `APPROVE` or `REQUEST CHANGES` with `path:line` evidence.
   - For behavioral steps where required by the profile (`standard`+, or `quick` when applicable), dispatch `verifier` (`role: "test"`, independent of implementer family) concurrently or immediately after to execute `$prove` and, where relevant, `$blast-radius` checks. (For read-only checks on the unchanged workspace, `step_reviewer` and `verifier` may run concurrently.)
3. **Triage and round advancement.** Follow the triage rules in `references/review.md`:
   - Count one round only after implementation and required review/verification return usable results. Resume interrupted phases in place.
   - If `step_reviewer` returns `APPROVE` and all required checks and verification evidence pass, mark the step **accepted**, skip remaining rounds, and release newly eligible dependents.
   - Otherwise, verify findings against code and evidence. Send only substantiated blocking findings or failed checks into **Round 2**.
   - **Round 3 (Assumption challenge):** If the same failure survives two rounds, begin Round 3 by explicitly naming the assumption both prior attempts relied on and running a targeted diagnostic check whose result differs if that assumption is false, before editing. If disproved, change approach within scope; if no safe fix is justified, report the blocker. (In `complex`/`critical` profiles, if root cause remains disputed after Round 2, you may consult `escalation` with a compact evidence package before Round 3.)
   - If Round 3 still fails, mark the step **blocked**, skip its dependents, finish independent work, and stop. **No automatic fourth round.**

## Verification

Follow `~/.codex/skills/flow/references/verification.md`, `~/.codex/skills/prove/SKILL.md`, and `~/.codex/skills/blast-radius/SKILL.md`:

- Capture baseline/reproduction before production edits. Keep original evidence across retries.
- An expected reproduction failure is acceptable only until its designated fix step turns it green.
- After all steps pass, run integrated checks and any required `$prove` and `$blast-radius` checks across the combined result. Mark unavailable checks explicitly as unverified; missing required evidence blocks approval.

## Live consumer validation (`$validate`)

After integrated `$prove` and `$blast-radius` checks pass—and **before** freezing edits for `$council`—run `~/.codex/skills/validate/SKILL.md` when required by the active profile (`profiles.tiers.<profile>.shipPlan.validation` in `flow.config.json`, or `as_applicable` in `quick`):

- Launch only the backing dependencies/backend simulators and affected consumer surfaces relevant to the diff (or record `NOT APPLICABLE` for pure docs/static changes with no runnable surface).
- Route fresh `validator` subagents (`--role validator`, one per affected surface in parallel on isolated simulators/tabs) to use the fix like a real consumer and try to break it.
- **Bounded fix-and-revalidate loop (max 2 rounds):** If `$validate` uncovers substantiated P0/P1 defects, fix the root cause cleanly (with step review and affected `$prove` checks) and re-run `$validate` on the affected surface(s). Never auto-loop past Round 2—if P0/P1 defects persist, stop and report the blocker. Tear down all spawned servers/emulators/tabs before freezing edits.
- Record any unverified surfaces or missing host runtimes explicitly so they appear in both `$council` context and the Owner's brief.

## Test cleanup

After `$validate` and before freezing edits, follow "Test cleanup" in `~/.codex/skills/flow/references/verification.md`. Do the scan, parity table, renames and fully covered deletions directly, without a subagent. If assertions must be moved or rewritten, run that as a normal step (`implementer_routine`, then `step_reviewer`). Test-only edits do not require another `$validate` run.

## Final approval (`$council`)

Once all steps pass, integrated verification succeeds, `$validate` completes cleanly, and test cleanup is recorded, **freeze edits** and run `~/.codex/skills/council/SKILL.md` using the seats configured under `profiles.tiers.<profile>.council.seats` in `flow.config.json`:

- Fill the parent's matching seat directly (recording its verdict before inspecting delegated verdicts); delegate every remaining seat read-only with blind voting via `route.mjs`.
- Report **APPROVED** when every step passed, required verification succeeded, and all required council seats return `APPROVE` on the exact same unchanged result. Follow `$council`'s **max 2-round cap** (Round 1 full blind review → Round 2 scoped re-verification only) and **split triage** (2-of-3 or 1-of-2): never auto-loop past Round 2, and never auto-patch contrived P2 edge cases or add out-of-scope machinery for a lone dissent—surface those directly to the user for a decision. Any subsequent edit invalidates Round 1 approvals and requires scoped Round 2 verification.

## Owner's brief

The user owns the result, so end every run with this brief, including blocked or rejected runs. Write it in plain English for someone who has not read the code. Build it from the ledger and the actual diff, not from memory. Keep all six headings; write "None" where nothing applies.

1. **What changed:** the behavior that is different now.
2. **Departures from the approved spec:** what differs and why.
3. **Decisions made without you:** choices the spec did not settle, the alternative passed over, and how hard each is to reverse.
4. **Most likely to break:** the realistic failure, and how the user would notice it.
5. **Not verified:** every gap in the evidence.
6. **Read this yourself:** the few `path:line` locations most worth the user's attention, and why.

Never use council approval as a reason to shorten or soften the brief.

Record the run once, from the thread that wrote the brief: `node ~/.codex/skills/flow/scripts/log-run.mjs append --json '{"project":"…","profile":"…","routingMode":"…","singleProvider":false,"parent":"…","stepsCount":0,"reworkRounds":0,"modelsUsed":[{"model":"…","reworkRounds":0}],"councilDecision":"…","councilRounds":0,"refreshes":0,"blockers":[],"outcome":"…","notes":"…"}'` (set `"singleProvider": true` for solo runs; no secrets or PHI; a logging failure never blocks the run).

After the brief, summarize: complexity profile, step counts and models/accounts used, verification evidence (`$prove` / `$blast-radius`), live consumer validation (`$validate`), every named council verdict, blockers (if any), and overall decision. Approval alone does not authorize pushing, opening a PR, merging, or deploying (use `$deliver` only if requested).
