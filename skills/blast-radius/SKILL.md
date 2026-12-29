---
name: blast-radius
description: Trace downstream consumers beyond direct callers and verify adjacent workflows through real execution when the user invokes $blast-radius or during $study/$ship-plan for shared changes.
---

# Blast Radius

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, `~/.codex/skills/flow/references/verification.md`, and `~/.codex/skills/flow/references/delegation.md`.

A list of callers alone does not establish safety. `$blast-radius` identifies what else can silently break when shared code, contracts, hooks, state, or persisted data change, and verifies the most consequential downstream workflows through real execution.

## Routing

Resolve workers via `route.mjs <parent> <mode> --role <step_key>` (adding `--single-provider` and omitting `--exclude-family` in `solo` mode):
- **Discovery / consumer tracing:** `explorer` and/or `code_locator` in parallel for broad shared surfaces.
- **Downstream execution checks:** `verifier` (pass `--exclude-family <implementerFamily>` inside multi-provider `$ship-plan`, or `--single-provider` without `--exclude-family` in `solo` mode).

Keep `$blast-radius` read-only with respect to production code.

## Protocol

1. **Map the change surface.** Identify every modified contract: function signatures, return shapes, error semantics, hooks/events, caches/query keys, database columns/serialization formats, environment/config keys, and shared UI primitives.
2. **Trace beyond direct callers.** Follow indirect and asynchronous consumers:
   - Persisted state, migrations, cached payloads, and backward compatibility with existing stored records
   - Retries, background workers, webhooks, and concurrent updates
   - Sibling screens, shared stores, derived selectors, and re-exports
   - External API/CLI consumers and test fixtures
3. **Rank consequential assumptions.** For the top downstream workflows (prioritizing data integrity, auth/permissions, user-visible regressions, and silent failures), state the exact assumption each consumer relies on.
4. **Execute targeted downstream checks.** Run existing integration/regression tests or focused read-only behavioral checks through those downstream paths. Observe actual outcomes.
5. **Declare what remains unverified.** Clearly separate **Verified safe (observed)**, **Regressed / Broken (evidence)**, and **Unverified (why)**.

## Output

Return a compact blast-radius report:
- **Blast radius summary & risk level** (`Low`, `Medium`, `High`)
- **Affected surfaces & downstream consumers** (with `path:line`)
- **Assumptions checked & execution results** (command/check + observed outcome)
- **Detected regressions or risky coupling** (or "None")
- **Unverified downstream paths** (and recommended check to close each gap)
