# petals

A local workflow server with its own web UI. You post an issue (or petals pulls
one from Jira), and petals runs it through an agentic workflow by driving
[T3 Code](https://github.com/pingdotgg/t3code) threads.

## How it works

```
Web UI ──HTTP/SSE──► petals server (Node + SQLite) ──spawn──► t3 thread start|send --wait --json ──► T3 Code
```

- **Intake:** a form in the UI, or a Jira poller (JQL over the REST API, so no public URL is needed).
- **Engine:** a state machine per issue. Each stage is one T3 thread run. Its prompt ends with a
  JSON verdict block (`{"status":"pass"|"fail"|"retry","summary":"..."}`), and petals gates on that.
- **UI:** a board of issues showing each one's stage, status, live log, and a link to its T3 thread.
  CLI exit code 2 means the agent is waiting on you, and the card says so.

## Why the `t3` CLI and not a plugin

T3 Code has no released plugin system yet. The maintainers say they will build it themselves.
The `t3` CLI (`~/.t3/bin/t3`) is the supported way to script T3 from the host. It mints its own
short-lived credential on every call, so petals needs no sign-in.

Limits to design around:
- An outside caller can't use `delegate_task`. Petals is the coordinator, and each stage is a top-level thread.
- T3 doesn't push events. Petals blocks on `--wait`, and after a restart it resumes with `t3 thread show --json`.
- The CLI isn't a versioned API. Keep every T3 call in one module.

## Requirements

- Node >= 22.13 (uses the built-in `node:sqlite`)
- T3 Code desktop app running, with `~/.t3/bin/t3` on hand
