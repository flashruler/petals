# Flow Multi-Provider Routing

All providers, model aliases, per-step model assignments, complexity profiles, and routing thresholds live in one file: [flow.config.json](flow.config.json) (overridable via `FLOW_CONFIG` or `--config <path>`).

To inspect or validate the active assignments at any time:

```bash
node ~/.codex/skills/flow/scripts/route.mjs --validate
node ~/.codex/skills/flow/scripts/route.mjs --summary
```

## Orchestration parent

Keep orchestration fixed on the thread's `inheritedProviderInstanceId`. Never move the parent to chase quota.

- The preferred default orchestrator (standard and `deep` tiers) and any per-provider overrides are defined under `orchestration` in [flow.config.json](flow.config.json).
- Call `orchestrator_capabilities` once per thread and reuse the result. Only re-call with `{ refresh: true }` if `route.mjs` reports `needsRefresh: true` (stale/expired/missing quota snapshot) or after a provider error.
- Preserve `inheritedProviderInstanceId`, routing `mode` (`auto`, `work-only`, `personal-only`), and complexity profile across phases and worktree handoffs. Verify a matching parent on resume.

## Pre-dispatch lookup

Immediately before every new delegation or parallel batch (including retries, verification, and final council), resolve the exact target via `route.mjs`:

```bash
node ~/.codex/skills/flow/scripts/route.mjs <inheritedProviderInstanceId> <mode> --role <step_key> [--tier deep] [--exclude-family <family>]
```

Examples:
- `node ~/.codex/skills/flow/scripts/route.mjs <parent> auto --role implementer_complex`
- `node ~/.codex/skills/flow/scripts/route.mjs <parent> auto --role step_reviewer --exclude-family <implementerFamily>`
- `node ~/.codex/skills/flow/scripts/route.mjs <parent> auto --role verifier --exclude-family <implementerFamily>`
- `node ~/.codex/skills/flow/scripts/route.mjs <parent> auto --role validator`
- `node ~/.codex/skills/flow/scripts/route.mjs <parent> auto --role orchestrator --tier deep`

Verify the selected `providerInstanceId` supports the returned `model` and `options` in `orchestrator_capabilities`. Record the selected `providerInstanceId`, `model`, and `options` with the task. Never reassign healthy or running work to chase quota. If a child dies on a transient provider error (5xx, timeout, live 429), follow "Runtime failure recovery" in [delegation.md](references/delegation.md).

## Account modes and selection rules

Provider instances in `flow.config.json` declare `scope`: `"work"`, `"personal"`, or `"shared"`.

- **`auto` (default):**
  - Multi-instance families compare `min(sessionRemaining, weeklyRemaining)`.
  - When the parent has `work` or `personal` scope, prefer the matching scope unless another eligible instance has at least `accountSwitchDelta` points more remaining or the preferred instance is ineligible.
  - When the parent has `shared` scope, select whichever eligible instance has higher remaining capacity (first declared wins ties).
- **`work-only` / `personal-only`:**
  - Restrict delegates strictly to instances matching that scope.
  - Exclude `shared` instances when `excludeSharedFromScopedModes` is `true`, unless explicitly authorized (`--allow-shared`). This excludes `antigravity`, so `council_lead` has no route in scoped runs: get user approval for either `--allow-shared` or a reduced council profile.
  - If the user requires the entire workflow on one account and the parent differs, explain before proceeding.

## Capacity bands and fail-closed safety

Thresholds are read from `routing` in `flow.config.json`:

| Band | Default range | Behavior |
| --- | --- | --- |
| `normal` | `> 50%` | Normal primary model assignment |
| `efficient` | `31%–50%` | Normal assignment; monitor shared-pool providers |
| `conserve` | `16%–30%` | Shift `routine: true` steps to `normal`/`efficient` authorized alternatives; reserve constrained family for high-value steps |
| `reserve` | `<= 15%` | Exclude instance from new automatic delegations |

Snapshots older than `maxSnapshotAgeMinutes`, missing/ambiguous quota windows, expired resets, or invalid percentages fail closed. Unused sessions (`usedPercent === 0` with null/absent `resetsAt`) are valid; used sessions and weekly windows always require a future `resetsAt`.

A null target, script error, or unsupported model means that step is unavailable. Report the reason and follow the phase's unavailable-role rule. Never guess, substitute an unauthorized model, drop a required council seat, or silently replace a `strictNoFallback` step (such as `escalation`).

When a quota snapshot is stale, expired, or missing, `route.mjs` automatically refreshes once when ACP MCP CLI access (`T3_ACP_MCP_NODE`) is available. If `route.mjs` still returns `needsRefresh: true` and `refreshed` is not already `true` (for example, in non-ACP threads), call `orchestrator_capabilities({ refresh: true })` and re-run `route.mjs` once before treating the provider family as unavailable or asking the user to refresh Usage → Limits. No background polling.
