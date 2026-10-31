# Theme Mode Toggle — Shaping Notes

## Scope

Add System / Light / Dark theme selection to the Petals web app as an accessibility
option. System follows the OS. The choice persists in the browser and applies before
first paint.

## Decisions

- The user approved the task outline.
- System mode is pure CSS: `color-scheme: light dark` on `:root` plus `light-dark()` token
  values. `html[data-theme]` forces one scheme. No `matchMedia` in app code, so tests need no stub.
- The choice is stored in `localStorage` under `petals-theme`; no stored value means System.
- The control is a native `<select>` styled with the existing `.ghostSelect`; it needs no new CSS.
- Colors move to ~15–25 role-based tokens. Near-identical light grays may merge, which may cause
  imperceptible light-mode changes; light mode must look the same by eye.
- Dark text must meet WCAG AA 4.5:1.
- The logo center disc becomes a transparent mask cutout instead of a theme-specific fill.
- `theme-color` follows the OS through two media-qualified metas; explicit overrides don't update it.
- Requires Chrome 123+, Safari 17.5+, Firefox 120+ for `light-dark()`.

## Open Questions

- Exact dark palette values beyond the suggested base are left to Task 3, bounded by the contrast criterion.

## Context

- **Visuals:** None
- **References:** `apps/web/src/ui/App.tsx:23-34` (header), `apps/web/src/ui/NewIssue.tsx:80,101` (`.ghostSelect`/`.pillSelect` usage), `apps/web/src/ui/App.module.css:1-4,60-61`, `apps/web/index.html:6`, `apps/web/src/ui/edelweiss.svg:14`, `apps/web/vitest.config.ts`
- **Study findings:** No theme support exists. ~100 lines of hard-coded hex colors in `App.module.css` (body `:2`, topbar `:6`, accent buttons `:12,18`), no CSS variables, no `color-scheme`, no saved preferences in web or server. Logo center disc fixed `#fbfbf9` (`edelweiss.svg:14`), loaded as `<img>` (`App.tsx:27`). `theme-color` fixed (`index.html:6`). jsdom lacks `matchMedia` (made moot by the CSS-only System mode). Only test-coupled class is `.markdown` (`test/RunView.test.tsx:928`).
- **Product alignment:** Accessibility option requested in the issue; keep the EDLW/Petals branding green accent.

## Standards Applied

- `apps/web/src/ui/App.module.css` — single CSS Module with `:global` rules; extend it, no new stylesheet.
- `apps/web/package.json` — use the existing typecheck, lint, test, and build scripts.
- `apps/web/test/RunView.test.tsx` — Testing Library + vitest/jsdom test style.
