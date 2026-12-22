# Flow Delegation Protocol

## Core rules

1. Call `orchestrator_capabilities` once per thread and reuse it.
2. Run `route.mjs` immediately before every delegation or parallel batch to resolve exact `providerInstanceId`, `model`, and `options` from [flow.config.json](../flow.config.json).
3. Use fresh `delegate_task` calls with `isolation: "shared"` (unless a task explicitly requires `"worktree"`), inherited permissions, and the exact target returned by `route.mjs`.
4. Follow each returned `next` instruction. Never poll (`task_status` loops, `sleep`, timers) or send follow-ups to finished children unless the user explicitly asks to continue a reviewer thread.
5. Forbid nested delegation inside child tasks unless explicitly required by a compatibility wrapper.
6. Reviewers (`role: "review"`) and researchers (`role: "research"`) are strictly read-only.
7. Never rotate accounts after dispatch or silently substitute an unauthorized model.

## Self-contained brief checklist

Every child brief must include:
- **Objective & role:** Exact task, step/round number (if executing), and read-only vs edit authority.
- **Owned scope & exclusions:** Explicit files/areas owned, files off-limits, and stopping condition.
- **Context & evidence:** Relevant approved spec excerpt, applicable repository rules, and prior findings (on retries, include only the current diff/changes and unresolved findings—never dump full history).
- **Required checks:** Exact commands or behavioral checks to run.
- **Handoff format:** Ask for a compact summary covering:
  1. Result / verdict
  2. Changed files or finding locations (`path:line`)
  3. Checks run and observed outcomes
  4. Supporting evidence (keep raw bulk logs with the worker)
  5. Remaining uncertainties or unverified paths
  6. Decisions made that the spec or brief did not settle, with the alternative passed over

## Effort option mapping

Each provider family's effort option key (`effortOption`) is configured in `providers.<family>` inside [flow.config.json](../flow.config.json) and translated automatically into `resolved.options` by `route.mjs`.

## Worktree and cross-worktree review handoffs

- In Git, never implement on `master`, `main`, `prod`, `production`, `uat`, `staging`, or `dev`. Use a linked worktree (`t3_worktree_handoff` last in the turn) with a `feat/`, `fix/`, or `chore/` branch, current local `HEAD` as `baseRef`, `startFromOrigin: false`, and a `continuationPrompt` preserving the routing mode, `inheritedProviderInstanceId`, complexity profile, and approved plan.
- When delegating a review to an agent in a separate worktree or remote checkout, supply an accessible commit or full `git diff --binary` patch including new files and uncommitted edits.
