---
name: prove
description: Directly prove that a change works against real artifacts, runtime behavior or executable tests (not just builds or static inspection) when the user invokes $prove or during $ship-plan verification.
---

# Prove It Works

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, `~/.codex/skills/flow/references/verification.md`, and `~/.codex/skills/flow/references/delegation.md`.

A compiling build, passing linter, or code reading alone never proves a behavior works. `$prove` produces direct, reproducible evidence against actual artifacts (unit/integration tests, before/after reproductions, targeted API/DOM checks). For live consumer and adversarial "try to break it" sessions across real simulators, browsers, or local backend stacks, use `$validate` (`~/.codex/skills/validate/SKILL.md`).

## Routing and independence

- Resolve the verification worker via `route.mjs <parent> <mode> --role verifier`.
- **Independence rule:** When invoked inside `$ship-plan` after an implementation step, pass `--exclude-family <implementerFamily>` so the verifier is independent of the model family that wrote the code. In `single-provider` (`solo`) mode, pass `--single-provider` and omit `--exclude-family` so the verifier runs as a fresh isolated subagent on the parent's family.
- When invoked standalone for a small local check, the parent may run checks directly or delegate `verifier` (`role: "test"`).
- Do **not** modify production code inside `$prove`. Temporary diagnostic checks or read-only probes must leave the working tree clean (unless explicitly adding a planned regression test).

## Evidence protocol

1. **Identify what must be proven.** Extract concrete user-visible acceptance criteria, bug symptoms, or behavior invariants to preserve.
2. **Choose the right direct proof** from `~/.codex/skills/flow/references/verification.md`:
   - **Bug fix:** Confirm the failing reproduction on unchanged code (or existing baseline record) and demonstrate the passing behavior on the fixed code.
   - **API / backend:** Execute real requests/commands and inspect the actual response and persisted state.
   - **UI / frontend:** Exercise rendered output and user interaction (use `preview_*` or `device_*` tools when browser/device work was requested, or real component/integration tests otherwise).
   - **Migration / data:** Run against realistic pre-migration records and inspect migrated output and edge cases.
   - **Refactor:** Run identical behavioral characterization checks before and after.
   - **CLI / tooling / config:** Run real invocations and verify exit codes, stdout/stderr, and side effects.
   - **Performance:** Compare before/after measurements on the same workload.
3. **Reject fake proof.** Flag mocked-away systems under test, tautological assertions, skipped tests, or setup errors masquerading as reproductions.
4. **Report concrete gaps.** If an environment dependency prevents running a check (e.g., missing credentials, unavailable external service), mark it explicitly as **UNVERIFIED** with the exact reason—never infer pass from static reading.

## Output

Return a compact proof report:
- **Proof verdict:** `PROVEN`, `FAILED`, or `INCOMPLETE (unverified gaps)`
- **Evidence table:** Acceptance criterion | Command / procedure | Observed result | Status
- **Edge cases exercised**
- **Unverified paths & blockers** (or "None")
