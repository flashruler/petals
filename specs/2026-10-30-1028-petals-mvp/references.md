# References for Petals MVP

## Similar Implementations

### ccdwyer/workflow-boards-plugin

- **Location:** https://github.com/ccdwyer/workflow-boards-plugin
- **Relevance:** Boards as state machines that drive coding agents in T3 Code, the closest prior art to petals.
- **Key patterns:** Board and step state-machine modeling, step usage tracking, agent port abstraction (`server/workflow/Services/WorkflowAgentPort.ts`).
- **Cautions:** Built as an in-app plugin on T3's removed V1 orchestration and the closed plugin SDK (PR #3993). Borrow ideas only, not code.

### ship-plan relay (the behavior petals replaces)

- **Location:** `~/.claude_work/skills/ship-plan/SKILL.md` step 5
- **Relevance:** The exact switch model → send orchestrator prompt → wait idle and no active children → switch back sequence, including the instance picker.
- **Key patterns:** Two-phase idle check (wait, then re-check children), always switching back.
- **Cautions:** It relies on a Haiku thread polling. Known bug: it switches back early when the parent idles while delegates are still running (user memory "ship-plan relay early switch-back").

### T3 `t3 thread` CLI

- **Location:** `/tmp/t3research/t3code/apps/server/src/cli/thread.ts:205-240` (token mint and MCP session), `:536-613` (launch and wait)
- **Relevance:** The reference MCP client for T3: how it mints a session, connects to `/mcp`, calls `t3_thread_launch`, `t3_thread_send`, and `t3_thread_wait`, and reads replies.
- **Key patterns:** `issueMcpClientSession` → `Bearer` → `mcpToolSession`. Finishing a run with `t3_thread_wait` and reading the timeline.
- **Cautions:** It mints in-process using server internals. Petals uses `t3 auth session issue --subject mcp-client` instead (Task 4 verifies this).

## Supporting Context

- `/tmp/t3research/t3code/apps/server/src/auth/EnvironmentAuth.ts:1284-1296`: `/mcp` accepts only `mcp-client` bearer-access-token sessions. The mode ceiling defaults to `approval-required` when not set.
- `/tmp/t3research/t3code/apps/server/src/mcp/McpToolAccess.ts:110-140` and `mcp/toolkits/orchestrator/handlers.ts`: which tools outside clients may call (`reads`, `writesThread`, `startsThread`) versus in-thread only (`actsAsCaller`: `delegate_task`, `task_*`, `create_threads`, `request_secret`).
- `/tmp/t3research/t3code/docs/user/outside-agents.md`: the supported outside-agent model and access levels.
- `/tmp/t3research/t3code/docs/orchestration-v2/orchestrator-mcp-server.md`: MCP endpoint transport and auth.
- `/tmp/t3research/t3code/apps/server/src/mcp/toolkits/project/tools.ts:121-140`: `t3_thread_launch` input including `workspaceStrategy`.
- AWS CodePipeline console (pipeline view, manual approval actions): the UI model.
- `~/dev/pi-agent-gui/`: the user's React + Vite + TS conventions.
