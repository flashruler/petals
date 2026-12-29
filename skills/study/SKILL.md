---
name: study
description: Investigate a software issue or proposed change read-only across specialized multi-provider researchers when the user invokes $study or the study phase of $flow. Trace causes, test assumptions and identify affected workflows before planning.
---

# Study

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, and `~/.codex/skills/flow/references/delegation.md` on start and resume. Keep the parent fixed. Balance every delegate with `route.mjs` before dispatch.

Use the supplied issue and relevant conversation. Ask only for a missing target or observable outcome that prevents investigation. Read applicable project instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`). Do not edit files, start implementation, or create a handoff thread.

## Research steps

When invoked standalone (outside `$flow`), classify and briefly announce the complexity profile (`quick`, `standard`, `complex`, or `critical`) using `profiles.tiers` and `profiles.escalationSignals` in `flow.config.json` before investigating. Cross-repo or multi-layer workflows (shared contracts, persisted state, or multiple client/backend surfaces) require at least `complex`.

Handle only `quick` or trivial single-lookup questions directly in the parent thread. For `standard`, `complex`, and `critical` investigations, call `orchestrator_capabilities` once, resolve delegates via `route.mjs <parent> <mode> --role <step_key>` (adding `--single-provider` when running in `solo` mode), and dispatch the profile's researchers (`profiles.tiers.<profile>.study.steps`) in parallel—even when the parent is also walking through a live UI or browser session itself. If any profile step is skipped, state why explicitly in the report:

| Step key (`flow.config.json`) | Purpose |
| --- | --- |
| `explorer` | Trace execution paths, dependencies, state transitions and data flow |
| `code_locator` | Locate relevant files, callers, consumers and reusable existing patterns |
| `mechanical` | Inventory test files, configs, references and check doc/schema consistency |
| `deep_investigator` | Diagnose complex causal relationships and conflicting cross-layer evidence |
| `challenger` | Challenge the leading diagnosis with competing explanations and disproving checks |

- **Encouraging real disagreement:** When dispatching `challenger`, supply the original symptom and observed evidence without anchoring it to the other researchers' narrative. Ask for the strongest competing explanation and the smallest read-only check that distinguishes the two.
- **No `escalation` in routine study:** Do not invoke the `escalation` auditor during `$study` unless a `critical` investigation deadlocks with contradictory direct evidence after `deep_investigator` and `challenger` have weighed in.
- **Unavailable step rule:** If `route.mjs` returns `null` for a step after checking authorized alternatives, report the gap and cover the check directly in the parent thread or with an available independent researcher. Never silently substitute an unauthorized model.

## Investigate

1. **Separate discovery from challenge.** Compare expected and observed behavior. Find the entry point and trace actual data and control flow to the earliest violated assumption or feature gap. Check whether existing code or configuration already solves it.
2. **Parallelize cleanly.** Launch independent researchers concurrently (up to 10 within host limits). Give each read-only researcher a distinct question, starting paths, exclusions, and stopping condition. Forbid nested delegation. Ask for a compact report: findings, `path:line` evidence, confidence, and unresolved risk. Allow at most one targeted follow-up round (max 2 researchers) if a decisive gap remains.
3. **Verify decisive claims yourself.** Read the cited source locations directly in the parent thread. Separate observed facts from inferences and open questions. Run the smallest safe read-only check that distinguishes competing hypotheses when available.
4. **Trace downstream impact.** For shared behavior, follow consumers beyond direct callers (persisted data, caches, retries, background jobs, sibling screens). Identify the most consequential workflows to preserve and concrete checks that would expose regressions. Find nearby patterns worth reusing.
5. **Discover the runtime stack.** Note what actually needs to be launched to validate this change end-to-end (check `.petals/runtime.json`, `AGENTS.md`/`CLAUDE.md`/`README.md`, Docker/cloud/backend emulators, dev servers, or iOS/Android/web/desktop/CLI targets) so planning and `$validate` know what to spool up.

## Report and hand off

Present a concise, structured study report (omitting empty sections):

- **Verdict & confidence** (lead with the answer; note revision/commit studied when available)
- **Observed vs expected behavior** (or feature gap)
- **Verified root cause** (with `path:line` evidence)
- **Competing explanations & distinguishing evidence**
- **Affected workflows & downstream risks**
- **Reproduction procedure** (safe, concrete steps or test command)
- **Runtime environment & validation surfaces** (backing backend/cloud simulators, affected client surfaces, launch/test-account pointers, or "No runnable surface")
- **Reusable existing patterns**
- **Remaining uncertainties & recommended next action**

Stop after reporting when invoked standalone. In `$flow`, pass this report directly into `$shape-spec` in the same conversation. If the issue is already resolved or the diagnosis is too uncertain to plan a safe change, present the evidence and stop.
