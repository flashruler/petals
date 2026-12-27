# Flow Review & Council Standards

## Engineering principles (YAGNI & Subtraction)

Include relevant rules in every implementation and review brief:

- **Implement for today's requirements.** Trace every change to an acceptance criterion, repository rule, or concrete risk. Follow nearby conventions and reuse existing code. Leave unrelated cleanup alone.
- **Subtract before you add.** Before adding a branch, wrapper, abstraction or config flag, check whether deleting, narrowing or folding into an existing path solves the problem more cleanly.
- **Prevent recurrence.** Prefer a single source of truth over flags that can disagree. Fix the earliest broken assumption with the smallest lasting safeguard (type constraint, boundary check or focused behavioral test).
- **Prove behavior.** Exercise observable behavior rather than coupling tests to internal implementation details.
- **Leave no test scaffolding.** Flag leftover reproduction harnesses, duplicate tests and test names that cite the workflow (`repro`, `Task 4`). These are non-blocking. A deleted test is a blocking finding when it leaves an acceptance criterion or fixed bug with no permanent test.
- **Check affected workflows.** Verify the most consequential downstream assumption by execution when feasible; otherwise state the exact evidence gap.

## Blocking vs non-blocking findings (P0/P1 bar)

A blocking finding (`REQUEST CHANGES`) is strictly reserved for **P0/P1 defects**:
1. Broken core acceptance criterion under a **realistic user flow**.
2. Crash, data loss, broken required check, or **real unmitigated security/PHI exposure** (not theoretical issues where server-side authorization already protects the data).
3. Concrete `path:line` or execution evidence, practical impact, and smallest sufficient fix within the approved spec.

**Must be non-blocking (`APPROVE` with optional notes):**
- Contrived or unrealistic preconditions (e.g., tiny desktop viewports, manually tampered URLs when backend authorization already holds, multi-step mid-flight unmount + cross-view races).
- Speculative defensive machinery or cache/state scaffolding outside the approved spec (especially changes touching out-of-scope files).
- Style preferences, naming nits, or hypothetical future extensions. Never chase arbitrary numeric scores.

**Root-cause rule:** If multiple findings stem from the same underlying assumption (e.g., caching lifetime or state ownership), fix the single root invariant cleanly—never bolt on layered workaround patches across unrelated pages.

## Step review triage (iterative review discipline)

- Verify reported findings against actual code and evidence before triggering another implementation round.
- Send only substantiated issues or failed required checks back to the implementer.
- Push back on scope creep: if review changes begin growing the diff beyond approved scope, stop and escalate to the user.
- For step reviews only: if a rejection rests on a demonstrable factual mistake, request one fresh read-only reassessment with counterevidence before counting the round.
- Never override a required vote.

## Final council protocol (`$council`)

- Freeze edits before launching final reviews.
- **Max 2 council rounds:**
  - **Round 1 (Full blind review):** Reviewers inspect the exact same starting-to-current state, approved spec, and verification evidence blindly—never seeing another reviewer's verdict before voting.
  - **Round 2 (Scoped re-verification only):** If substantiated P0/P1 findings required edits, re-verify *only* that Round 1's blocking findings were resolved cleanly and introduced no regressions. Reviewers are **explicitly forbidden** from opening fresh fishing expeditions for unrelated P2 edge cases on untouched paths.
  - **Hard stop after Round 2:** Never auto-loop into Round 3+. If dissent remains after Round 2, stop and hand the remaining findings and votes to the user.
- **Split triage (2-of-3, or 1-of-2 in `quick`/`standard`):** When exactly 1 seat returns `REQUEST CHANGES` and every other seat returns `APPROVE`, verify the lone finding directly against the P0/P1 bar:
  - If it is a genuine P0/P1 bug, fix the root cause (within approved scope) and run scoped Round 2.
  - If it is a P2 / contrived precondition / out-of-scope hardening ask, **do not auto-implement or re-loop**—stop and present the split (`2-OF-3` or `1-OF-2 SPLIT (NEEDS DECISION)`) alongside the lone reviewer's note so the user can accept as-is or opt into the extra hardening.
- **No vote shopping:** Never recruit a replacement reviewer to overturn dissent.
- **Edit invalidation:** Any edit after Round 1 invalidates Round 1 approvals and requires scoped Round 2 verification (or full Round 1 only if the user authorizes a major scope change).

## Escalation auditor policy

Reserve the `escalation` step (defined in [flow.config.json](../flow.config.json) with `strictNoFallback: true`) strictly for:
- Unresolved technical disagreements between independent council seats.
- Bugs surviving two implementation rounds whose root cause remains disputed.
- Critical-profile changes touching security, auth, concurrency or irreversible migrations when risk warrants additional independent scrutiny.
- Explicit user request.

Always supply the `escalation` auditor with a compact, self-contained evidence package (spec, diff, verification evidence, specific disagreement)—never the raw full session transcript.
