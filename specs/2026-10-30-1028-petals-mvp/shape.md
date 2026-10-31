# Petals MVP — Shaping Notes

## Scope

Petals is a local GUI and controller for the `/flow` workflow (`/study` → `/spec` → `/ship-plan`
→ three-pass-orchestrator). The UI is modeled on AWS CodePipeline. The MVP proves three things:
an outside app can drive T3 Code threads through the whole flow, the human gates can live in
petals, and petals can replace ship-plan's Haiku relay with a correct one. It is structured so
that scaling up is additive: new adapters, new pipelines, Postgres, and auth, with no engine
or UI rewrite.

## Decisions

- **MVP depth (user):** stages plus petals as the relay. Petals controls stage boundaries, gates, and the ship model switch. The three-pass orchestrator itself is unchanged and runs inside the thread.
- **Intake (user):** a manual form only. Jira later as a second `IssueSource` adapter.
- **Stack (user):** a pnpm TS workspace: zod contracts, Hono server with SSE, React + Vite web, SQLite through Drizzle (Postgres later as a driver swap).
- **One T3 thread per run**, launched in a new worktree (`feat/petals-<short-id>`), like `/flow`. The orchestrator's step 0 then finds a linked worktree and proceeds with no handoff.
- **Stage boundaries are turns.** Petals sends one prompt per stage. Each turn ends with a fenced `petals` JSON block. Gates are `needs_input` results, not T3's question tool, so petals owns the approval UX.
- **Skills are referenced by path, not copied.** Petals wraps them the way `/flow` does ("follow SKILL.md with these changes only"), so improvements to the skills flow through to petals.
- **Ship relay correctness:** done means turn ended + `activeChildren == 0` on two consecutive checks. This fixes the known early switch-back where the relay saw an idle thread while delegates were still running. The model is always switched back in `finally`.
- **T3 access:** MCP over HTTP with a `mcp-client` bearer from `t3 auth session issue --subject mcp-client` (accepted by `EnvironmentAuth.authenticateMcpClient`, `EnvironmentAuth.ts:1284-1296`). This gives `includeSubagents` listing and `t3_thread_configure`, which the `t3 thread` CLI lacks. Task 4 verifies it before the adapter is built.
- **Built to scale:**
  - pipelines are versioned data
  - runs pin `pipelineVersion`
  - state = reducer over an append-only event log
  - side effects carry idempotency keys and resume on boot
  - every external system sits behind a port
  - API types are shared from contracts
- **Local only:** binds to 127.0.0.1, with no auth in the MVP. Auth is a later Hono middleware.

## Open Questions

- Whether a `mcp-client` session's default mode ceiling (`approval-required` when no ceiling is set) is enough for the orchestrator's delegates to edit files without T3 prompts. Task 4 records it. If not, petals will either set the run's mode with `t3_thread_configure` or surface the T3 approvals as "Needs you in T3".
- Whether the spec skill follows the "don't use the question tool, end with `needs_input`" override reliably. If not, the engine's `pendingRequest` → `needs_user_in_t3` path still lets the run continue through T3.

## Context

- **Visuals:** None supplied. The UI reference is AWS CodePipeline's pipeline view (stages as columns, actions as cards, manual approval actions, execution history).
- **References:** `~/.claude_work/skills/{flow,study,spec,ship-plan}/SKILL.md`, `~/.codex/skills/three-pass-orchestrator/SKILL.md`, T3 Code source at `pingdotgg/t3code@6575ce32` (cloned at `/tmp/t3research/t3code`).
- **Study findings:** No `/study` report. Research earlier in this thread established:
  - T3 has no shipped plugin system. The maintainers will build their own (#16047 closed 2026-10-27).
  - `@t3tools/plugin-sdk` came from a closed PR (#3993).
  - The `t3 thread` CLI is a thin MCP client (`apps/server/src/cli/thread.ts:205-240`).
  - Outside callers can't use `delegate_task` and the other `actsAsCaller` tools (`apps/server/src/mcp/toolkits/orchestrator/handlers.ts:22-36`).
  - `/mcp` accepts only `mcp-client` bearer sessions (`apps/server/src/auth/EnvironmentAuth.ts:1284-1296`).
- **Product alignment:** The project README (`~/dev/petals/README.md`) states the goal: a local workflow server with its own UI that drives T3 Code threads.

## Standards Applied

- `~/dev/petals/README.md`: all T3 calls in one module; the CLI and T3 tool shapes are not a versioned API.
- Ponytail (session mode): smallest complete change, no speculative options. A `shortcut:` comment for any known limit.
- `~/dev/pi-agent-gui/package.json`: the React, Vite, and TypeScript versions and ESM convention for the user's TS projects.
