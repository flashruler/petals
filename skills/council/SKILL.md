---
name: council
description: Run an independent, blind multi-provider review panel over a frozen branch, diff or completed implementation when the user invokes $council or during final $ship-plan approval. Read-only.
---

# Council

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, `~/.codex/skills/flow/references/delegation.md`, and `~/.codex/skills/flow/references/review.md`.

`$council` is strictly read-only. Never modify files while a council is underway.

## Seats

Determine required seats from `profiles.tiers.<profile>.council.seats` in `flow.config.json` (or default to all configured council seats excluding `escalation` when invoked standalone). Resolve every delegated seat via `route.mjs <parent> <mode> --role <seat_key>` (even in `single-provider` / `solo` mode, council runs multi-provider so other configured providers perform the final blind review):

| Seat | Step key (`flow.config.json`) | Primary lens (reviews whole result) |
| --- | --- | --- |
| **Architecture & Spec** | `council_lead` | Architecture, cross-step integration and complete spec compliance (also covers quality/simplification in 2-seat configs) |
| **Quality & Simplification** *(3-seat preset)* | `council_quality` | Maintainability, subtraction ("review for subtraction"), abstractions and code quality |
| **Correctness & Regressions** | `council_correctness` | Realistic user-path correctness, behavioral regressions and unmitigated security/data-loss risks |
| **Escalation (Reserved)** | `escalation` | Invoked **only** on unresolved critical deadlock, risk-based escalation, or explicit user request (`strictNoFallback: true`) |

- Every reviewer reviews the **entire** change; primary lenses guide attention without restricting what any reviewer can flag.
- If the active parent matches one of the seats, record the parent's own verdict **before** inspecting delegated verdicts. Delegate every remaining seat as a fresh read-only `delegate_task` (`role: "review"`) resolved via `route.mjs`.
- If `route.mjs` reports `needsRefresh: true` (stale, expired, or missing quota snapshot) and `refreshed` is not already `true`, call `orchestrator_capabilities({ refresh: true })` and re-run `route.mjs` once before treating the seat as unavailable.
- If a required seat's provider family is still unavailable (`route.mjs` returns `null`), **do not silently drop the vote or replace it with an already-represented family.** Report the quota/availability block and ask the user whether to pause or explicitly approve a reduced profile.

## Voting rules

1. **Freeze edits first.** Capture starting ref / base diff (`git status`, `git diff`, new/untracked files), approved spec (if any), verification evidence (`$prove` / `$blast-radius` outputs), the test cleanup result (with the parity table and removed tests, if any), and live consumer validation evidence (`$validate` report, surfaces exercised, screenshots/observations, and any unverified gaps).
2. **Round 1 — Blind, concurrent full review.** Give every delegated seat the exact same state, spec/criteria, and verification evidence. Never share one reviewer's verdict or draft notes with another before all votes are collected. Explicitly instruct `council_correctness` to evaluate realistic user flows and **not** reject for contrived multi-step races, unrealistic viewport dimensions, tampered URLs already protected by backend auth, or out-of-scope defensive machinery.
3. **Strict P0/P1 blocking bar.** Each seat must return an explicit verdict:
   - `APPROVE` (optional non-blocking notes allowed for P2 edge cases, minor polish, or speculative hardening)
   - `REQUEST CHANGES` (**strictly** for P0/P1 defects: broken core acceptance criterion under realistic usage, crash, data loss, unmitigated security/PHI exposure, or broken required check — citing `path:line` or execution evidence, impact, and smallest in-scope fix)
   Reject style nitpicking, contrived preconditions, scope creep outside the approved spec, and arbitrary score chasing.
4. **Decision & split handling.**
   - **APPROVED:** Every required seat returned `APPROVE` on the exact same unchanged result, and required verification evidence is present.
   - **Split with one dissent (2-of-3, or 1-of-2 in `quick`/`standard`):** Verify the lone finding directly against the P0/P1 bar in `~/.codex/skills/flow/references/review.md`.
     - If genuine P0/P1: fix the root cause cleanly (avoiding whack-a-mole patches across out-of-scope files) and proceed to **Round 2**.
     - If P2 / contrived / requires out-of-scope scaffolding: **do not auto-edit or re-loop.** Stop and present the split (2-of-3 or 1-of-2) plus the lone dissenting note to the user so they can accept as-is or explicitly request the extra hardening.
   - **Multi-seat dissent or missing vote:** Blocks approval. Never shop for a replacement vote to overturn dissent.
5. **Round 2 — Scoped re-verification only (hard cap: 2 council rounds).**
   - After fixing substantiated Round 1 P0/P1 findings (and re-running affected verification and `$validate` if consumer-facing behavior changed), run Round 2 **scoped strictly to confirming that Round 1's blocking findings are fixed cleanly with no new regressions.**
   - Explicitly forbid Round 2 reviewers from starting fresh fishing expeditions for unrelated P2 edge cases on untouched code.
   - **Never auto-loop past Round 2.** If dissent or disagreement persists after Round 2, stop and hand the evidence and verdicts to the user (or consult `escalation` only if the user asks or a genuine critical P0 deadlock exists).

## Output

Present a clear council summary:
- **Overall decision:** `APPROVED`, `2-OF-3 SPLIT (NEEDS DECISION)`, `1-OF-2 SPLIT (NEEDS DECISION)`, or `REQUEST CHANGES` (with revision / working-tree state reviewed)
- **Named votes table:** Seat, model/account, verdict, and concise summary
- **Blocking findings** (grouped and deduplicated, with `path:line`, impact, and smallest fix)
- **Non-blocking notes & subtraction opportunities**
- **Verification gaps** (if any)

Council approval alone does not authorize pushing, opening a PR, merging, or deploying.
