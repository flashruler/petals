# EDLW/Petals Branding — Baseline

## Status

**Task 2 is blocked and not accepted.** The current checkout does not contain the intended UI base. No production code was changed.

## Checkout and UI Base Evidence

- `git rev-parse HEAD` → `06731cb86c754a52532d9deea5eef4cdb6ab9e04`.
- `git ls-tree -r --name-only HEAD` → `.gitignore`, `README.md`, and `package.json`; no application files are tracked.
- `git ls-tree -r --name-only HEAD -- apps/web` → no output.
- File checks for `apps/web/src/ui/App.tsx`, `apps/web/src/ui/App.module.css`, `apps/web/index.html`, and `apps/web/package.json` → all `ABSENT`.
- `node --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("package.json","utf8")); console.log(JSON.stringify({name:p.name,scripts:p.scripts??null,packageManager:p.packageManager??null},null,2))'` → `{ "name": "petals", "scripts": null, "packageManager": null }`.
- `rg --files -g 'AGENTS.md' -g 'CLAUDE.md' .` → no repository instruction files found in this checkout. No applicable instruction files were found in its checked parent directories.

## Baseline Checks

Unavailable; these checks were **not run and are not passing results**. The required `@petals/web` package and its scripts are absent, and the root `package.json` declares no scripts or package manager:

- `pnpm --filter @petals/web test` — unavailable.
- `pnpm --filter @petals/web typecheck` — unavailable.
- `pnpm --filter @petals/web lint` — unavailable.
- `pnpm --filter @petals/web build` — unavailable.

The documented root startup command `pnpm dev` is also unavailable because no `dev` script or web application is present.

## Runtime Reproduction

Not performed and not verified. There is no UI to launch, so the existing flower glyph and “petals” header were not observed and no screenshot was captured. Missing UI code does not satisfy the reproduction check.

## Prerequisite

Supply or switch this checkout to the intended UI-containing base, including the `apps/web` target files, its actual scripts and setup instructions, and any applicable `AGENTS.md` or `CLAUDE.md` instructions. Then rerun the untouched-code baseline checks and have the orchestrator perform runtime reproduction check 1. Do not proceed to Task 3 until Task 2 is accepted.

## Resumed 2026-10-31: base = checkpoint fcaf1c0

User authorized checkpoint fcaf1c0 as the base (commit "Restore Petals MVP from T3 checkpoint fcaf1c0").

- Baseline `pnpm --filter @petals/web test|typecheck|lint|build`: 18/18 tests pass; typecheck, lint, build clean. Failures: none.
- Runtime check 1 (before): `visuals/before-desktop.png`, `visuals/before-375.png`. Observed ✿ glyph + "petals", title "Petals", link name "Petals home".
- After change, same commands: 18/18 pass; typecheck, lint, build clean. No new failures.
- Runtime checks (after, Chrome via playwright-core, `visuals/after-*.png`):
  1. Edelweiss logo + "EDLW/Petals" at 1280px. Pass.
  2. Title "EDLW/Petals"; link name "EDLW/Petals home". Pass.
  3. From /new, brand link returns to /. Pass.
  4. 375px: brand 22–174px, Runs 203–235px, New issue 263–353px; no overlap, no horizontal overflow. Pass.
