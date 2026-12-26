# Flow Runtime Validation Reference (`$validate`)

`$validate` complements `$prove` and `$blast-radius`:

| Skill | Purpose | Typical method |
| --- | --- | --- |
| `$prove` | Deterministic proof that acceptance criteria hold | Targeted unit/integration tests, API probes, before/after reproductions |
| `$blast-radius` | Safety check for downstream consumers of shared code | Consumer tracing + targeted downstream execution checks |
| `$validate` | Real-world consumer & adversarial validation | Launch real simulators, browsers, desktop/CLI apps, and local backend emulators; use like a human and try to break it |

## 1. Stack-agnostic runtime discovery

Resolve what to launch in this order:

1. **Optional repo manifest (`.petals/runtime.json`)** — If present at the repository root (or workspace root), use its declared `dependencies` and `targets` directly.
2. **Project documentation & spec** — Check the active spec's `plan.md` Validation section, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, and `CONTRIBUTING.md` for local startup, simulator, emulator, and test-account instructions.
3. **Automatic stack detection** — Inspect manifests, project directories, and changed files to infer dependencies and surfaces:

### Backing dependencies / backend simulators

| Signal in repository | Likely backing service to launch |
| --- | --- |
| `docker-compose*.yml` / `compose*.yml` | Containerized local stack (DB, cache, queue, cloud emulator) |
| `localstack*`, `template.yaml` / `samconfig.toml`, `serverless.yml`, `cdk.json` + local scripts | Local cloud/AWS simulator (LocalStack, AWS SAM local, Serverless Offline, SST, etc.) |
| `firebase.json` (`emulators` block) | Firebase Emulator Suite (`firebase emulators:start`) |
| `supabase/config.toml` | Local Supabase stack (`supabase start`) |
| Backend manifests (`package.json` server/api scripts, `pyproject.toml`, `manage.py`, `go.mod`, `Cargo.toml`, `Procfile`) | Local API/backend server + local DB/cache dependency |
| `.env.example` / `.env.local` pointing to localhost ports | Indicator of required local API/emulator endpoints |

### Client / consumer validation surfaces

| Signal in repository | Surface type | How subagent launches & drives it |
| --- | --- | --- |
| `ios/*.xcworkspace`, `ios/*.xcodeproj`, React Native / Expo / Flutter / Capacitor iOS | `ios` | T3 `device_list` → `device_open` (`platform: "ios"`) → build/install app → drive with returned `agent-device` CLI + `device_screenshot` |
| `android/build.gradle*`, React Native / Expo / Flutter / Capacitor Android | `android` | T3 `device_list` → `device_open` (`platform: "android"`) → build/install app → drive with returned `agent-device` CLI + `device_screenshot` |
| Vite / Next / Nuxt / SvelteKit / CRA / Astro / Angular / static web app | `web` | Start dev/preview server → T3 `preview_open` (`reuseExistingTab: false`, `target: { kind: "environment-port", port }`) → `preview_snapshot` / `preview_act` / `preview_resize` |
| Electron / Tauri / macOS SwiftUI / desktop app | `desktop` | Launch local dev or packaged desktop app and exercise real user flows + logs |
| API / Lambda / Worker / GraphQL / gRPC service (no UI changed) | `api` | Start local backend/emulator → exercise real multi-step client HTTP/WS/event sessions, auth, error cases, and persisted state |
| CLI binary / SDK / library | `cli` / `library` | Execute built binary or consumer script inside a clean temporary workspace with realistic and malformed inputs |

## 2. Diff-aware target selection

Never spool up heavy runtimes that cannot observe the change, and never skip a backing dependency that the changed surface requires:

1. Map modified files (and downstream `$blast-radius` consumers) to discovered targets.
2. Select only targets whose `paths` or runtime dependency graph intersect the change.
3. Resolve transitive `dependsOn` backing services (for example: mobile change → needs local backend simulator + bundler + iOS & Android simulators; web-only change → needs local backend simulator + web dev server + browser, **not** mobile simulators).
4. If multiple platforms share code (e.g., React Native / Flutter shared UI), validate **all available platforms** (`ios` and `android`) in parallel when both simulators are available on the host; if one platform is unavailable on the host, validate the available one and mark the other explicitly **UNVERIFIED**.
5. If a change has no runnable runtime surface (docs, comments, type-only refactors with no runtime entrypoint), mark `$validate` as `NOT APPLICABLE` with a one-line explanation.

## 3. Optional `.petals/runtime.json` schema

Any repository (single-app or multi-service monorepo) may optionally add `.petals/runtime.json` so Petals never has to guess how to start or stop local stacks:

```json
{
  "$schema_version": 1,
  "safety": {
    "localOnly": true,
    "testAccountsDoc": "LOCAL_TEST_ACCOUNTS.md"
  },
  "dependencies": {
    "backend-sim": {
      "description": "Local cloud/backend emulator and API",
      "cwd": "backend",
      "start": "npm run dev:local",
      "ready": { "url": "http://127.0.0.1:4000/health", "timeoutSec": 60 },
      "stop": "npm run stop:local"
    }
  },
  "targets": {
    "web": {
      "type": "web",
      "paths": ["apps/web/**", "packages/shared/**"],
      "dependsOn": ["backend-sim"],
      "cwd": "apps/web",
      "start": "npm run dev -- --port 5173",
      "ready": { "url": "http://127.0.0.1:5173", "timeoutSec": 30 },
      "port": 5173
    },
    "ios": {
      "type": "ios",
      "paths": ["apps/mobile/**", "packages/shared/**"],
      "dependsOn": ["backend-sim"],
      "cwd": "apps/mobile",
      "buildAndInstall": "npm run ios:build-sim",
      "appId": "com.example.app"
    },
    "android": {
      "type": "android",
      "paths": ["apps/mobile/**", "packages/shared/**"],
      "dependsOn": ["backend-sim"],
      "cwd": "apps/mobile",
      "buildAndInstall": "npm run android:build-emu",
      "appId": "com.example.app"
    }
  }
}
```

All fields except `targets` (and each target's `type`) are optional. When `.petals/runtime.json` is absent, `$validate` falls back cleanly to project docs and automatic stack detection.

## 4. Parallel subagent isolation & T3 tooling rules

- **Shared dependencies start once:** Boot shared backing services (backend/cloud emulator, local DB) before fanning out parallel client subagents so concurrent validators never fight over the same backend port.
- **Dedicated mobile simulator per subagent:** Call `device_list` before dispatching. Assign each concurrent mobile validator a distinct `hostId` and `deviceId`. Never share one simulator between two parallel subagents.
- **Follow T3 Device rules:** Inside T3 Code, mobile validators must call `device_open({ hostId, deviceId })`, drive app launches, taps, text entry, alerts, and recordings through the returned `agent-device` CLI, and inspect screens with `device_screenshot`. Use `xcrun simctl`, `adb`, or project scripts only for building, installing, Metro/bundlers, port forwarding, and log streaming. If T3 `device_*` tools are unavailable on a non-T3 host, report the limitation or fall back only as permitted by the host environment.
- **Dedicated browser tab per subagent:** Web validators use `preview_open({ reuseExistingTab: false, target: { kind: "environment-port", port } })` and pass their own `tabId` on every `preview_*` call. Close tabs opened by validation before finishing.
- **Guaranteed teardown:** Track every PID, Docker Compose project, emulator, or tab started by `$validate` and stop them on completion or error. Never terminate pre-existing processes owned by the user.

## 5. Consumer & adversarial ("try to break it") checklist

Adapt probes to the actual surface and feature—keep them realistic (real user behavior, not impossible synthetic races):

1. **Natural end-to-end journey:** Cold launch, sign in as a realistic user role, navigate through real menus/links, complete the feature, verify visual quality and observable persistence.
2. **Messy inputs:** Empty submit, whitespace-only, very long strings, unicode/emojis/special chars, boundary numbers/dates, invalid formats, paste/edit/clear cycles.
3. **Impatient user behavior:** Rapid double-tap / double-click on submit buttons, navigating away mid-request, pressing Back/Cancel and retrying, refreshing the page or backgrounding/relaunching the app mid-flow.
4. **Layout & responsive checks:** Portrait/landscape or desktop/mobile viewport resize, keyboard covering inputs, scrolling long lists, empty/error/loading states, clipped text or overlapped controls.
5. **State, auth & resilience:** Kill-and-relaunch or hard-reload persistence, switching accounts/records, unauthorized/expired state handling, offline or local backend error recovery (when locally testable without affecting live environments).
6. **Silent error audit:** Inspect browser console, failed network responses, Metro/Xcode/Logcat output, or local backend logs—a UI that looks fine while throwing unhandled exceptions or 500s is a finding.
