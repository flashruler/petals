---
name: arena
description: Generate competing independent designs from multiple model families, critique tradeoffs and synthesize the simplest sound architecture when the user invokes $arena or during complex/critical $shape-spec planning. Read-only.
---

# Arena

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, and `~/.codex/skills/flow/references/delegation.md`. Keep planning strictly read-only—do not edit project files or start implementation.

Use `$arena` when a problem has multiple plausible architectural approaches, high migration/compatibility risk, or an explicit user request to compare options before committing to a spec.

## Participants

Resolve delegates via `route.mjs <parent> <mode> --role <step_key>` from `flow.config.json`:

| Seat | Step key (`flow.config.json`) | Assignment |
| --- | --- | --- |
| **Proposal A (Parent / Lead)** | `orchestrator` (current parent) | Independently derive a complete solution from requirements and codebase evidence before reading Proposal B |
| **Proposal B (Independent Architect)** | `architect` (`--exclude-family <parentFamily>`) | Independently propose an alternative architecture from the same problem statement and evidence—**never shown Proposal A** |
| **Evaluator / Challenger** | `challenger` (`--exclude-family <parentFamily>,<proposalBFamily>`) | Blindly critique both proposals (labeled Option A and Option B without model attribution), expose overlooked constraints, invalid states, and subtraction opportunities |

If a third family is unavailable due to quota or account mode, report the gap and run two independent families (Proposal A vs Proposal B) with direct parent evaluation rather than silently duplicating the same family. In `single-provider` (`solo`) mode, pass `--single-provider` and omit `--exclude-family` so Proposal B (`architect`) and the evaluator (`challenger`) run as fresh blind subagents on the parent's family without invoking other providers.

## Protocol

1. **Frame the problem neutrally.** Define the objective, hard constraints, non-goals, relevant source paths, and known study findings without prescribing an implementation.
2. **Generate Proposal A first (blind).** Write or lock Proposal A in the parent thread before inspecting Proposal B's output.
3. **Dispatch Proposal B in parallel or fresh.** Delegate `architect` (`role: "design"`, read-only) with the exact same problem frame and evidence. Ask for:
   - Core design & data/control flow
   - Files/interfaces changed and what can be **removed or reused**
   - Edge cases, failure modes and migration impact
   - Verification strategy
   - Key risks and honest weaknesses of its own proposal
4. **Independent evaluation (`challenger`).** Once both proposals exist, delegate `challenger` (`role: "review"`, read-only) with the problem frame plus anonymized Proposal A and Proposal B. Evaluate both across eight criteria:
   1. **Correctness** (eliminates invalid states and meets requirements)
   2. **Simplicity** ("Subtract before you add"—smallest sufficient change)
   3. **Existing architecture fit** (reuses established codebase patterns)
   4. **Maintainability** (clear ownership, low cognitive load)
   5. **Regression & compatibility risk**
   6. **Testability** (direct behavioral verification)
   7. **Reversibility & migration impact**
   8. **Implementation scope**
5. **Synthesize the winner.** Pick one coherent base design—defaulting to the **simplest solution that fully satisfies requirements**, not the most elaborate one. Incorporate specific, justified improvements from the other proposal or challenger critique without creating a Frankenstein hybrid.

## Output

Present a concise Arena decision report:
- **Winning approach & rationale** (and any adopted refinements)
- **Side-by-side comparison table** across the 8 criteria
- **Rejected alternative(s) & concrete reasons**
- **Material tradeoffs, risks & subtraction wins**
- **Recommended next step** (e.g., feed into `$shape-spec` Gate 1 outline, or stop if standalone)
