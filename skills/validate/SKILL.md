---
name: validate
description: Run independent subagents that spool up the right simulators, dev servers, or local backend emulators for the repository, exercise the completed change like a real consumer, and actively try to break it when the user invokes $validate or during $ship-plan before final council.
---

# Validate Like a Consumer

Read and follow `~/.codex/skills/flow/ROUTING.md`, `~/.codex/skills/flow/flow.config.json`, `~/.codex/skills/flow/references/delegation.md`, `~/.codex/skills/flow/references/validation.md`, and `~/.codex/skills/flow/references/review.md`.

Unit tests and targeted proofs (`$prove`) confirm expected contracts, not that the real app holds up in a consumer's hands. `$validate` launches the actual runnable stack for the project—only the backing services and client surfaces relevant to the change—and dispatches independent subagents to use it like a real user and actively try to break it.

Keep `$validate` strictly **read-only with respect to production code**. Validator subagents launch runtimes, interact, capture evidence, and report findings—they never patch source code while testing.

## 1. Discover what to launch (stack-agnostic)

Follow the discovery matrix in `~/.codex/skills/flow/references/validation.md` to determine the exact runtime plan for *this* repository and *this* diff:

1. **Check repo-declared runtime config and docs first:** Look for `.petals/runtime.json` (optional), the active spec's `plan.md` Validation section, and local setup instructions in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, or `CONTRIBUTING.md`.
2. **Auto-detect when undeclared:** Inspect repository manifests, build/project files, and the actual changed files + `$blast-radius` consumers to identify:
   - **Required backing dependencies / backend simulators** (e.g., local cloud/API emulators, Docker Compose stacks, LocalStack/SAM/Serverless/Firebase/Supabase emulators, local databases, API dev servers, bundlers).
   - **Affected consumer surfaces** (`ios`, `android`, `web`, `desktop`, `api`, `cli`, or `library`).
3. **Launch only what applies:**
   - Web-only change → launch web frontend (+ required local backend/emulator if the flow needs it); do **not** boot mobile simulators.
   - Mobile change → launch affected simulator(s) (iOS Simulator and/or Android Emulator when cross-platform and available) + required local backend/emulator and bundler.
   - Backend/API change → launch local backend/cloud emulator + validate end-to-end API consumer flows (and affected client surface when feasible).
   - CLI / library / desktop change → launch real CLI binary, consumer harness, or desktop app in a clean temp workspace.
   - Pure docs, comments, types, or static config with no runnable behavior → report `NOT APPLICABLE` with reason and stop.
4. **Safety and hygiene checks before launch:**
   - **Local / sandbox only:** Never run exploratory or break-it tests against production or shared staging unless the user explicitly opted in. Confirm local/emulator endpoints and test accounts first.
   - **Avoid collisions:** Inspect already-running ports/containers and open devices (`device_list`) before starting anything. Do not kill or overwrite unrelated user processes.

## 2. Provision shared dependencies, then fan out validator subagents

1. **Shared backing services first (when multiple surfaces depend on them):** Start shared dependencies (such as a local backend, database, or cloud emulator) once in the parent or a single setup step, wait for readiness checks, and record every spawned PID/container/port for guaranteed teardown. If a single surface owns its full stack, that subagent may start and stop it itself.
2. **Allocate isolated surfaces per subagent:**
   - **iOS / Android simulators (T3 Code):** Call `device_list` first. Assign each concurrent mobile validator a **distinct** `hostId` + `deviceId`. Pass those IDs in the child brief and instruct the child to use `device_open` (which boots the simulator, shows it in T3's Device panel, and returns the bound `agent-device` CLI) and `device_screenshot` to inspect screens. Never instruct children to drive UI interactions or screenshots with raw `xcrun simctl` / `adb` when T3 `device_*` tools exist (reserve build/install/Metro/port-forward/logs for CLI commands).
   - **Web frontends (T3 Code):** Instruct each concurrent web validator to open its own tab via `preview_open` with `reuseExistingTab: false` and act only on its returned `tabId` (closing tabs it opened during teardown). Test both desktop and mobile viewports (`preview_resize`) when responsive behavior matters.
   - **API / CLI / Desktop:** Give each subagent an isolated temp directory, distinct test account/tenant, or non-colliding port.
3. **Route validator subagents:** Resolve each validator via:
   ```bash
   node ~/.codex/skills/flow/scripts/route.mjs <parent> <mode> --role validator [--single-provider]
   ```
   Each validator runs as a fresh read-only QA subagent (`role: "test"`, isolated from implementation history; no `--exclude-family` unless explicitly requested, so the configured QA driver runs consistently across tiers; pass `--single-provider` in `solo` mode). Launch one subagent per affected surface concurrently with:
   - The user-facing objective, acceptance criteria, and summary of what changed
   - Exact surface ownership, device/port/URL details, and local test credentials/endpoints (never pasting secrets unnecessarily; point to local test account files when appropriate)
   - Required consumer journeys + adversarial probes to run
   - Explicit teardown and handoff instructions

## 3. Consumer & adversarial ("try to break it") protocol

Each validator subagent validates as a real consumer—not by calling internal helpers or mocking the app under test:

1. **Cold start and real entry:** Open/launch fresh, sign in naturally if required, and navigate through the actual UI/CLI/API path to reach the changed behavior.
2. **Core consumer journey:** Complete the full happy path end-to-end. Visually inspect screenshots/snapshots at key transitions and inspect console, network, Metro/Xcode/Logcat, or backend logs for silent errors, warnings, failed requests, layout clipping, or stuck spinners.
3. **Actively try to break it (realistic consumer stress):**
   - **Inputs & boundaries:** empty/whitespace input, overly long strings, special/unicode characters, invalid formats, paste/autofill, rapid double-tap or double-submit.
   - **Interruption & navigation:** back/forward mid-flow, switching tabs/screens, cancel and retry, background/foreground app, orientation/viewport resize, full reload or kill-and-relaunch to verify persistence.
   - **State & recovery:** empty states, scrolling/pagination edges, stale cache/refresh coherence, switching accounts/records, offline or simulated backend failure recovery when locally testable.
   - **Adjacent sanity:** Touch closely related screens or commands to catch obvious visual or behavioral regressions.
4. **Stay grounded in the P0/P1 bar:** Classify findings clearly into **P0/P1 blockers** (broken user journey, crash, data loss/corruption, silent error, stuck UI, broken persistence, unmitigated security/privacy leak) vs **P2 polish/UX notes**. Never flag contrived impossible setups as blockers.

## 4. Teardown and report

Always tear down every dev server, backend simulator/container, and browser tab spawned for this validation run (leaving pre-existing user processes untouched) and verify `git status` has no stray validation artifacts.

Return a compact validation report:
- **Validation verdict:** `VALIDATED`, `FAILED (P0/P1 defects found)`, `INCOMPLETE (environment gaps)`, or `NOT APPLICABLE`
- **Environment & stack launched:** backing services/emulators started, client surfaces/simulators used, and teardown confirmation
- **Consumer journeys & break-it matrix:** Surface | Scenario (happy path / adversarial) | Observed behavior | Evidence (screenshot/log/output) | Status
- **Confirmed defects (P0/P1 blockers):** exact repro steps, observed vs expected behavior, screenshot/log evidence
- **UX / polish notes (non-blocking P2):** optional observations for the user
- **Unverified surfaces & blockers:** any platform, emulator, or dependency that could not be booted—explicitly marked **UNVERIFIED** with exact reason (never inferred as pass)
