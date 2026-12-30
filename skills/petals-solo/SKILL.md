---
name: petals-solo
description: "Single-provider variant of Petals ($flow): keeps orchestration, study, planning, implementation, step review, verification and validation on the current parent's provider family, bringing in other providers only for final $council."
---

Read and follow `~/.codex/skills/flow/SKILL.md` (with `~/.codex/skills/flow/ROUTING.md` and `~/.codex/skills/flow/flow.config.json`) in **`single-provider` (`solo`) mode** for the user's request and any explicit complexity tier (`$petals-solo quick|standard|complex|critical ...`).

In `single-provider` (`solo`) mode:
- **Pin all non-council work to the parent's provider family:** pass `--single-provider` to `route.mjs` for every delegation in `$study`, `$shape-spec`, `$arena`, `$ship-plan` (implementers, `step_reviewer`, `verifier`, `validator`), `$prove`, `$blast-radius`, and `$validate`, and **omit `--exclude-family`**. Independence comes from fresh isolated subagents on the pinned family rather than cross-family exclusion.
- **Orchestrate directly in the current parent thread:** skip `ship-plan`'s `## Claude parent` relay so a Claude thread does not hand off orchestration to another provider.
- **Keep final `$council` multi-provider:** run `$council` normally (without restricting to one family) so the other configured providers perform the final blind review.
- **Preserve `single-provider` (`solo`) mode** in the progress ledger and every worktree handoff (`t3_worktree_handoff`), and set `"singleProvider": true` when calling `log-run.mjs append`.
