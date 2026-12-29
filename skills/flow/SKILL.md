---
name: flow
description: Run the full multi-provider engineering workflow (study, shape-spec with both planning approvals, ship-plan with verification, live consumer validation and council, plus optional delivery) in one T3 thread when the user invokes $flow.
---

# Flow

Orchestrate the end-to-end engineering workflow across all configured provider instances using one central configuration file: `~/.codex/skills/flow/flow.config.json`.

## Start and routing

Read and follow `~/.codex/skills/flow/ROUTING.md` and `~/.codex/skills/flow/flow.config.json` on start and resume.

- **Orchestrator:** Keep orchestration fixed on `inheritedProviderInstanceId` (configured under `orchestration` in `flow.config.json`). Never move the parent to chase quota.
- Call `orchestrator_capabilities` once per thread. Resolve every new delegation via `route.mjs <parent> <mode> --role <step_key>` before dispatch (pass `--single-provider` and omit `--exclude-family` on non-council steps when running in `single-provider` / `solo` mode). If `route.mjs` returns `needsRefresh: true` (and `refreshed` is not already `true`), call `orchestrator_capabilities({ refresh: true })` and retry `route.mjs` once before treating a provider family as unavailable. Preserve routing mode (`auto`, `work-only`, `personal-only`), `single-provider` (`solo`) mode if active, `inheritedProviderInstanceId`, and complexity profile in every handoff.
- **Single-provider (`solo`) mode (`$petals-solo`, `$petals solo`, or `$flow solo`):** Keep orchestration, `$study`, `$shape-spec` (including `$arena`), `$ship-plan`, step review, `$prove`/`$blast-radius`, and `$validate` strictly on the parent thread's provider family (skip `ship-plan`'s `## Claude parent` relay; pass `--single-provider` without `--exclude-family`). Independence for `step_reviewer`, `verifier`, `challenger`, `architect`, and `validator` comes from fresh isolated subagents on that family. Final `$council` remains multi-provider so other configured providers perform the final blind review.
- Run in the main conversation. Do not dispatch `$flow` itself as a child or create a relay thread. Resume at the pending question, approval, or task when the user replies. Honor pauses, cancellations, or narrowed scope immediately.

## Adaptive complexity classification

Classify the request at start using `profiles.tiers` in `~/.codex/skills/flow/flow.config.json` unless the user explicitly specifies a tier (`$flow quick|standard|complex|critical ...`):

| Profile | Typical scope | Investigation steps | Planning | Default implementer step | Verification & Validation | Final council seats (`flow.config.json`) |
| --- | --- | --- | --- | --- | --- | --- |
| `quick` | Localized change, copy/validation fix | Parent only | Direct | `implementer_routine` | `$prove` & `$validate` as applicable | 2 seats (`council_lead`, `council_correctness`) |
| `standard` | Typical feature or scoped fix | Selective (`explorer`, `code_locator`) | Selective interrogation | `implementer_scoped` | `$prove` + `$validate` required, `$blast-radius` selective | 2 seats (`council_lead`, `council_correctness`) |
| `complex` | Shared refactor, cross-layer bug, multi-consumer | Parallel (`explorer`, `code_locator`, `deep_investigator`, `challenger`) | Selective `$arena`, interrogation required | `implementer_complex` | `$prove` + `$blast-radius` + `$validate` required | 2 seats in default Claude+Codex config (3 seats with Gemini preset) |
| `critical` | Auth, migrations, concurrency, high-risk architecture | Full parallel (+ `mechanical`) | `$arena` + interrogation required | `implementer_critical` | `$prove` + `$blast-radius` + `$validate` required | 2 seats (or 3 with Gemini preset) + risk-based `escalation` |

Escalate complexity during investigation or planning if any risk signal in `profiles.escalationSignals` emerges (shared contracts, persisted data/migrations, auth/security, concurrency/async state, multiple consumers, unresolved architectural disagreement, or repeated failed attempts). Announce the selected profile and any escalation briefly.

## Phases

Read each phase skill in full and follow them in order using the original request and user amendments throughout:

1. **Investigate (`$study`).** Follow `~/.codex/skills/study/SKILL.md` using the active complexity profile. Present the study report. Reuse a current study for the same issue. Stop if the issue is already resolved or blocked by unresolved diagnosis uncertainty.
2. **Plan (`$shape-spec`).** Follow `~/.codex/skills/shape-spec/SKILL.md` with the study findings and active profile. Run `~/.codex/skills/arena/SKILL.md` and design interrogation when required by the profile or design ambiguity.
   - **Gate 1 (Outline approval):** Present the outline, scope, dependencies, verification & runtime validation strategy (`$prove`, `$blast-radius`, `$validate` surfaces/emulators) and material tradeoffs. Wait for explicit outline approval.
   - **Gate 2 (Full spec approval):** Present the full drafts of `plan.md`, `shape.md`, `standards.md` and `references.md`. State clearly that approving the full spec in `$flow` starts implementation. Wait for explicit approval. Outline approval or a change request never starts execution.
3. **Execute (`$ship-plan`).** After explicit full-spec approval, read `~/.codex/skills/ship-plan/SKILL.md` in full and follow it directly in the current parent thread (in multi-provider mode, a Claude parent follows that skill's "Claude parent" section; in `single-provider` / `solo` mode, a Claude parent skips it and runs directly). Preserve the approved plan, complexity profile, routing mode, `single-provider` (`solo`) mode if active, and `inheritedProviderInstanceId` through any worktree handoff, resuming execution only without repeating study or planning. Execution includes task-routed implementation, independent step reviews, `$prove` / `$blast-radius` verification, live consumer runtime validation (`$validate`), bounded final `$council` approval, the 6-heading **Owner's brief**, run logging (`log-run.mjs append`), and the closing run summary (even on `quick`, blocked, or rejected runs).
4. **Optional post-approval delivery (`$deliver`) & reflection (`$reflect`).** Final council approval does **not** authorize pushing, opening a PR, merging, or deploying. Offer `$deliver` only if the user asks to prepare/monitor a PR, and `$reflect` if the user wants to capture lessons or calibrate `flow.config.json`.
