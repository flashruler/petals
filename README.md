# petals

Petals is a local web app that sends an issue through a T3 Code workflow: Source → Study → Spec (two approval gates) → Ship → Done.

## Requirements and setup

- Node.js 22.13 or newer and pnpm.
- `better-sqlite3` uses a native Node addon. Install normally with `pnpm install`; pnpm 10 may report ignored build scripts. If SQLite cannot load and `better-sqlite3` is listed, use `pnpm approve-builds` to allow that package and rerun `pnpm install`. A compatible prebuilt binary may avoid compiling; source builds need Python, `make`, and a C/C++ compiler toolchain for node-gyp.
- For live runs, keep the T3 Code desktop app running and make sure `~/.t3/bin/t3` is available.

```sh
pnpm install
pnpm dev
```

Open <http://localhost:5173>. Vite serves the UI on port 5173 and proxies `/api` to the petals server on port 4000. The server binds to `127.0.0.1` only. SQLite data is stored at `~/.petals/petals.sqlite` by default; set `PETALS_DB=/path/to/petals.sqlite` to use another file.

## Fake runtime

Try the UI and approval flow without T3:

```sh
PETALS_RUNTIME=fake pnpm dev
```

The fake runtime provides one project named **Petals fake project** and returns scripted Study, Spec, and Ship results. To exercise the failed-turn UI, run `PETALS_RUNTIME=fake PETALS_FAKE_BAD_TURN=1 pnpm dev`; Study then ends without a valid `petals` result block. Fake mode does not mint a T3 token.

Set `PETALS_FAKE_EXHAUSTED=1` with fake mode to show an exhausted Task 9 and exercise granting more Ship passes.

`PETALS_FAKE_PAUSE_AFTER_RECEIPT=1` is a server-test hook that holds an accepted Spec delivery while shutdown/restart recovery is exercised; it is not a normal fake-development mode.

## Live T3 runs

In T3 mode (the default), `pnpm dev` starts Petals and prints a T3 sign-in URL. Open it, choose **Full access**, and approve Petals. Full access lets Petals start T3 threads without repeated tool or command approval prompts; Petals still pauses at its two Spec approval gates. The OAuth bearer is kept in memory only. T3 does not issue a refresh token, so restarting Petals or letting the session expire requires approving the sign-in again.

To use the legacy CLI-issued, approval-required session instead:

```sh
PETALS_T3_AUTH=cli pnpm dev
```

This mode asks T3 to approve gated tool requests as before. Neither mode stores a T3 credential in SQLite or a file.

### Disposable runtime-check project

Use a disposable, committed project and a running T3 Code app for a real run:

```sh
mkdir -p /tmp/petals-sandbox
cd /tmp/petals-sandbox
git init -b main
printf '# Petals sandbox\n' > README.md
printf '{"name":"petals-sandbox","private":true,"type":"module"}\n' > package.json
git add README.md package.json
git -c user.name='Petals Sandbox' -c user.email='petals@example.invalid' commit -m 'Initialize sandbox'
~/.t3/bin/t3 project add /tmp/petals-sandbox
```

From the petals repository, run `pnpm dev`, open <http://localhost:5173>, submit a small issue against `petals-sandbox`, then approve the two Spec gates in the run view. Confirm the run links to a T3 thread on a `feat/petals-…` worktree branch and reaches Done. Use this disposable project for runtime checks because Ship can edit and commit files in its worktree.

## Architecture

- **HTTP and UI:** the React/Vite app uses the Hono API and SSE event stream. The API accepts manual issues, lists local T3 projects, and serves run state and approval actions. There is no user authentication; keep the services on loopback.
- **Ports:** the engine depends on an `IssueSource`, an `AgentRuntime`, an `EventStore`, and a clock. The server selects either the T3 adapter or the fake runtime; all T3 calls live under `apps/server/src/t3/`.
- **Event log and recovery:** SQLite stores issues, runs, and append-only events; the engine rebuilds run state and resumes incomplete runs. A pending T3 tool or question request stays in T3 for a person to resolve; Petals neither answers nor cancels it. An ambiguous delivery is a separate **Needs you in T3** case and is retried only during reconciliation on server startup. Because default OAuth has no refresh token, approve the sign-in again after a restart before that recovery can run. Shutdown detaches the local wait without cancelling T3 work.
- **Pipelines as data:** the built-in `flow` pipeline defines stages, actions, prompts, approval gates, and Ship model configuration. Custom pipelines should use globally unique action IDs; the engine currently resolves some actions by ID across stages.

If the local MVP needs to grow, a Jira intake adapter can implement `IssueSource`, a Postgres-backed event store can implement `EventStore`, and auth middleware can guard the API. Those are extension points only; they are not included in this local-only app.
