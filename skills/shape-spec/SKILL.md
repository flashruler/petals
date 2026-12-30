---
name: shape-spec
description: Plan a feature or change as an approved, dependency-aware implementation spec with optional Arena competing designs and design interrogation. Use for $shape-spec, the $spec alias or the planning phase of $flow. Planning is read-only.
---

# Shape spec

Work in the current conversation and mode. During planning, do not create directories, write files, or implement production changes. Use the supplied request, any matching `$study` findings, and the active complexity profile from `~/.codex/skills/flow/flow.config.json`. Reuse verified findings, ruled-out hypotheses, and source references; check only missing, disputed, or stale facts.

## 1. Gather only the context needed

- Resolve the project root (current directory outside Git). Read applicable `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` instructions. When `agent-os/` exists, use `agent-os/specs/` and relevant standards from `agent-os/standards/index.yml`; otherwise use `specs/`. Fill gaps from repository guides, manifests, tests, and lint configs. Cite sources and distinguish mandatory rules from suggestions. Never invent missing standards.
- Inspect named references or find the closest existing implementation (label inferred references). Use read-only researchers via `route.mjs` only for independent gaps where they materially help.
- Confirm outcome-changing choices, optional standards, or missing UI references only when they materially affect the spec. Use the host's question tool when available, otherwise ask directly and wait. Group related questions and lead with a recommendation.

## 2. Arena and design interrogation

Before locking an outline for consequential work:

- **Competing designs (`$arena`):** Required for `critical` profile and selective for `complex` profile whenever multiple plausible architectural approaches exist. Follow `~/.codex/skills/arena/SKILL.md` to generate independent proposals across configured model families, evaluate them across the 8 criteria, and synthesize the simplest design that meets requirements.
- **Design interrogation:** Required for `complex` and `critical` profiles (selective for `standard`). Before Gate 1, challenge the proposed plan—delegating to the `challenger` step via `route.mjs` for `complex`/`critical` (adding `--single-provider` in `solo` mode):
  1. Are we solving the actual root problem?
  2. Can existing functionality satisfy the requirement?
  3. **Subtract before you add:** What branch, wrapper, or abstraction can be deleted or folded in?
  4. Are there invalid states or contradictory flags the design permits?
  5. What happens during partial failure, retries, or concurrent updates?
  6. Which existing workflows could regress (`$blast-radius`), and what check proves safety?
  7. How will we directly prove it works (`$prove`), and what real runtime surfaces/simulators must `$validate` launch to consumer-test and try to break it?
- **Simplification rule:** Choose the smallest change that meets the objective. Exclude speculative extensions. Model valid states at the point of ownership when flags could otherwise disagree. For recurring failures, prefer one durable safeguard (type constraint, boundary validation, or behavioral regression test).

## 3. Task-level execution design

Read [references/spec-format.md](references/spec-format.md) relative to this skill.

- Plan baseline and reproduction (Task 2) before production edits whenever behavior changes. Name the permanent suite for each reproduction test; choose a temporary harness only with a stated reason.
- Make every task self-contained for a cold `$ship-plan` implementer: list exact repository file paths in `Worker ownership` (existing files to edit, new files to create, and exact test files—never vague labels like "store", "components", or "corresponding tests"), specify settled contracts, symbol/modality mappings, state transitions, and failure guards in `Work`, and include a concrete runnable `Validation` command (`$prove` / `$blast-radius` checks where applicable) on every task.
- Parallelize only independent tasks with disjoint file ownership and non-overlapping verification.
- Tag each implementation task with its complexity tier (`mechanical`, `routine`, `scoped`, `complex`, or `critical`) so `$ship-plan` routes it to the matching `implementer_<tier>` step in `flow.config.json`.

## 4. Two explicit approval gates

1. **Gate 1 — Outline approval:** Select a local timestamp and lowercase hyphenated slug (`<= 40` chars). Present the proposed spec path, active complexity profile, scope and exclusions, task outline with complexity tiers and dependencies, verification & runtime validation strategy (`$prove`, `$blast-radius`, and `$validate` surfaces/backend simulators—or why not applicable), and material tradeoffs (including `$arena` synthesis if run). Ask for outline approval or changes, then wait.
2. **Gate 2 — Full-spec approval:** After outline approval, present the complete drafts of `plan.md`, `shape.md`, `standards.md`, and `references.md` in separate fenced blocks, plus any visuals. Ask for full-draft approval or changes, then wait. On revision, re-show changed documents in full and renew approval. Reconfirm the outline if scope or dependencies materially change.

## Handoff

- **Standalone (`$shape-spec` / `$spec`):** Full-draft approval completes planning. State the exact proposed path and point to `$ship-plan` (Claude Code uses `/ship-plan`). Wait for an explicit execution request.
- **Inside `$flow`:** State clearly before Gate 2 that approving the full draft starts implementation. Return the approved draft, path, and complexity profile to `$flow` only after explicit consent. If the user approves the design but defers execution, stop.
