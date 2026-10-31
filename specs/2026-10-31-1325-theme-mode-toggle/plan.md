# Theme Mode Toggle — Implementation Plan

## Objective

Users can pick System, Light, or Dark from the app header. System follows the OS
setting live. The choice survives reloads and applies before first paint (no flash
of the wrong theme).

## Scope

### In scope

- Replace hard-coded colors in `apps/web/src/ui/App.module.css` with ~15–25 CSS custom
  properties whose values come from `light-dark(<light>, <dark>)`.
- `color-scheme` on `<html>`: `light dark` by default (System), forced to `light` or
  `dark` by `html[data-theme]`.
- A System / Light / Dark `<select>` in the header nav, styled with the existing `.ghostSelect`.
- Persist the choice in `localStorage` key `petals-theme` (`"light"` | `"dark"`; absent = System).
- Inline pre-paint script in `apps/web/index.html` that applies the saved choice.
- Two `theme-color` meta tags with `media="(prefers-color-scheme: light|dark)"`.
- Make the logo's center disc in `edelweiss.svg` transparent (mask) so it reads on both backgrounds.

### Out of scope

- Server-side or per-account theme storage.
- High-contrast or additional color themes.
- Updating `theme-color` when an explicit Light/Dark choice disagrees with the OS (browser chrome tint only).
- Theme transitions or animation.
- Redesigning light mode.

## Acceptance Criteria

- Header shows a select labelled "Theme" with options System, Light, Dark; default System.
- Choosing Dark sets `data-theme="dark"` on `<html>`, stores `petals-theme=dark`, and the whole
  UI (page, header, cards, tables, forms, markdown, status pills, callouts, buttons) turns dark.
- Choosing Light forces light even when the OS is dark; choosing System removes `data-theme` and
  the stored key, and the UI follows the OS, including live OS changes.
- Reload keeps the choice with no visible flash of the other theme.
- Light mode looks the same as before by eye (near-identical grays may merge into one token).
- In dark mode, body and muted text, links, and status-pill text meet WCAG AA 4.5:1 against their backgrounds.
- Native controls (select popups, scrollbars, textarea) follow the active theme.
- The logo is legible in both themes with no light disc in dark mode.

## Constraints

- Keep the existing CSS Module structure; global rules use `:global(...)` as `App.module.css:1-4` already does.
- No new dependencies.
- No `matchMedia` in app code: System mode is handled entirely by CSS (`color-scheme: light dark` + `light-dark()`).
- `localStorage` access must be wrapped in try/catch (private mode / disabled storage must not break the app).
- Class name `.markdown` must remain (`apps/web/test/RunView.test.tsx:928`).
- `light-dark()` requires Chrome 123 / Safari 17.5 / Firefox 120 or later; this is acceptable for this local tool.

## Verification

- **Baseline checks:** `pnpm install && pnpm --filter @petals/web typecheck && pnpm --filter @petals/web lint && pnpm --filter @petals/web test` — run on the untouched code in Task 2; failures there are pre-existing.
- **Reproduction:** New test `apps/web/test/App.test.tsx` renders `<App />` at `/` (with `fetch` stubbed to return an empty runs list) and asserts that a combobox named "Theme" exists with options System, Light, Dark, and that selecting Dark results in `document.documentElement.dataset.theme === "dark"` and `localStorage.getItem("petals-theme") === "dark"`, and that selecting System removes both. It fails on the untouched code because no theme control exists. Dark colors themselves are checked by Runtime check 2, because jsdom does not compute `light-dark()`.
- **Runtime checks:** web, `pnpm dev`, open the web app URL Vite prints.
  1. Runs page, OS in light mode, no stored choice → header shows Theme = System; UI is light (original symptom: no theme control and no dark option).
  2. Select Dark → page, header, runs table, and status pills are dark and legible; logo has no light disc.
  3. Open a run with markdown and the approval callout, and the New issue page → markdown, callouts, inputs, selects, and buttons are dark and legible; select popup is dark.
  4. Reload → still Dark, no flash of light.
  5. Select System, switch the OS (or DevTools "Emulate prefers-color-scheme") between light and dark → UI follows live.
  6. Select Light with OS/emulation in dark → UI stays light.

## Execution Protocol

- Execute this plan with `$three-pass-orchestrator` (via `/ship-plan` in Claude Code); models are chosen there, not here.
- Give each task its own maximum of three implementation passes.
- Preserve the dependency waves and file-ownership boundaries below.

## Task 1: Save Spec Documentation

Create `specs/2026-10-31-1325-theme-mode-toggle/` and save the approved planning artifacts:

- `plan.md` — This implementation plan
- `shape.md` — Scope, decisions, and context
- `standards.md` — Applicable standards and repository rules
- `references.md` — Similar implementations and useful source paths

### Acceptance

- The saved files match the approved draft.

### Validation

- Confirm every required file exists and contains the approved content.

## Task 2: Baseline and Reproduce

- **Depends on:** Task 1
- **Worker ownership:** `specs/2026-10-31-1325-theme-mode-toggle/baseline.md` and `apps/web/test/App.test.tsx`
- **Work:** Run the baseline checks (the worktree has no `node_modules`, so `pnpm install` first) and record every failure in `baseline.md`. Add `apps/web/test/App.test.tsx` as described under Reproduction: stub `fetch` with `vi.stubGlobal` returning `{ runs: [] }` (match `runsResponseSchema` in `@petals/contracts`), render `<App />`, use `screen.getByRole("combobox", { name: "Theme" })` and `fireEvent.change`. Clear `localStorage` and `document.documentElement.dataset.theme` in `afterEach`. Confirm it fails because the Theme combobox is not found, not because of a setup or import error. Change no production code.
- **Acceptance:** `baseline.md` lists pre-existing failures (or "none"); the reproduction test fails because the Theme control is missing.
- **Validation:** `pnpm --filter @petals/web exec vitest run --config vitest.config.ts test/App.test.tsx`

## Wave 1

### Task 3: Theme tokens and dark palette

- **Depends on:** Task 2
- **Worker ownership:** `apps/web/src/ui/App.module.css`
- **Work:**
  - Add a `:global(:root)` block defining `color-scheme: light dark` and ~15–25 custom properties, each `light-dark(<current light value>, <dark value>)`. Roles: page bg, topbar bg, surface (cards/tables/composer), subtle fill (columns, hover fills), borders, text strong/body/muted/eyebrow/placeholder, accent (button bg, hover, link, text-on-accent), focus ring, status pairs (running, succeeded, failed, stopped: text + bg + dot), attention/approval callout (bg, border, text), error (text + bg).
  - Add `:global(:root[data-theme="light"]) { color-scheme: light; }` and `:global(:root[data-theme="dark"]) { color-scheme: dark; }`.
  - Replace every hex, `white`, and `#fff` color in the file with the matching `var(--…)`. Near-identical light grays may merge into one token; distinct roles must not.
  - Suggested dark base (adjust for contrast): page `#141814`, topbar `#181d19`, surface `#1c211d`, subtle fill `#232923`, border `#2e352f`, text `#e4e8e2`, body text `#c9d0c8`, muted `#9aa59c`, accent button `#2f6540` with `#fff` text, link/accent text `#8cc49a`. Status and callout dark variants: dark-tinted backgrounds with light-tinted text of the same hue.
  - Do not add selector-specific styles; the theme select reuses `.ghostSelect`.
- **Acceptance:** `grep -nE '#[0-9a-fA-F]{3,8}\b|\bwhite\b' apps/web/src/ui/App.module.css` matches only lines inside the `:global(:root)` token block. Dark text/background pairs listed in Acceptance Criteria are ≥ 4.5:1 (computed with a one-off WCAG contrast calculation; report the ratios in the task summary). Light mode is visually unchanged by eye.
- **Validation:** the grep above; `pnpm --filter @petals/web build`; Runtime checks 1–3 and 6.

### Task 4: Theme selector, persistence, pre-paint, and logo

- **Depends on:** Task 2
- **Worker ownership:** `apps/web/src/ui/App.tsx`, `apps/web/index.html`, `apps/web/src/ui/edelweiss.svg`
- **Work:**
  - `index.html`: replace the single `theme-color` meta with two using `media="(prefers-color-scheme: light)"` (`#f7f7f4`) and `media="(prefers-color-scheme: dark)"` (`#141814`). Add an inline `<script>` in `<head>` before the module script: `try { const t = localStorage.getItem("petals-theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; } catch {}`.
  - `App.tsx`: `const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "system")`. Add `<select aria-label="Theme" className={styles.ghostSelect} value={theme} onChange={…}>` with options `system` / `light` / `dark` (labels System, Light, Dark) inside the header `nav`, before the Runs link. On change: for light/dark set `document.documentElement.dataset.theme` and `localStorage.setItem("petals-theme", v)`; for system `delete document.documentElement.dataset.theme` and `localStorage.removeItem("petals-theme")`. Wrap storage calls in try/catch. No `matchMedia`.
  - `edelweiss.svg`: remove the `#fbfbf9` center circle at line 14. Instead wrap the petal group in a `<mask>` that cuts out a radius-5 circle at (16,16), so the cutout is transparent. Keep the petal and dot fills `#4c885a`.
- **Acceptance:** the reproduction test passes; the logo shows no light disc on a dark header; reload keeps the choice without a flash.
- **Validation:** `pnpm --filter @petals/web test`; `pnpm --filter @petals/web typecheck && pnpm --filter @petals/web lint`; Runtime checks 1, 2, 4, and 5.
