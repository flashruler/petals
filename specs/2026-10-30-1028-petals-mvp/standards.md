# Standards for Petals MVP

## Mandatory Repository Instructions

No `CLAUDE.md`, `AGENTS.md`, or `agent-os/` exists in `~/dev/petals`, its parent `~/dev`, or the
home directory. The rules below come from the repo's README and the user's established workflow
and session constraints.

### `~/dev/petals/README.md`

- Node ≥ 22.13; uses ESM (`"type": "module"`).
- Keep every T3 call in one module; the `t3` CLI and T3 MCP tool shapes are not a versioned API.
- Petals is the coordinator; each stage is a top-level thread (outside callers cannot `delegate_task`).

### Workflow skills (referenced, not modified)

- `~/.claude_work/skills/flow/SKILL.md`: the order study → spec → ship-plan in one thread, and the "follow SKILL.md with these changes only" wrapping pattern.
- `~/.claude_work/skills/ship-plan/SKILL.md`: implementation runs in a git worktree on a non-protected branch (`master`, `main`, `prod`, `production`, `uat`, `staging`, `dev` are protected), the orchestrator prompt text (step 5.4), and the model-switch and switch-back behavior that petals takes over.
- `~/.codex/skills/three-pass-orchestrator/SKILL.md`: the progress file at `$(git rev-parse --git-dir)/three-pass-progress.md`, lines `Task N · pass P of 3 · pending|in progress|accepted|exhausted|skipped`. The orchestrator ends turns while delegates run.

### Security

- Never log or persist the T3 bearer token. Mint it per server process, keep it in memory, and redact it in errors.
- Bind the HTTP server to 127.0.0.1 only.
- Treat issue text as untrusted input passed to agents. Validate API input with zod. Never interpolate issue text into shell commands (petals spawns only fixed commands: `t3 auth session issue`, `pick-account.sh`, `git rev-parse`).

## Confirmed Standards and Conventions

### `~/dev/pi-agent-gui/package.json` (the user's closest TS + React project)

- `"type": "module"`, React ^19.1, Vite ^8, TypeScript ~6.0.3, `@vitejs/plugin-react` ^6.

### Ponytail (active session mode)

- Smallest complete change. No abstraction, option, or config nobody asked for. Use the standard library or installed dependencies before adding new ones.
- New non-trivial logic gets a small test. A known limit gets a `shortcut: <limit>, <when to upgrade>` comment.
- Never cut validation at trust boundaries, error handling that prevents data loss, or security.
