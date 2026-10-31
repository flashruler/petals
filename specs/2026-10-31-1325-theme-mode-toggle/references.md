# References for Theme Mode Toggle

## Similar Implementations

### Native select in the composer

- **Location:** `apps/web/src/ui/NewIssue.tsx:80,101`; styles `apps/web/src/ui/App.module.css:60-61`
- **Relevance:** The house style for a compact dropdown.
- **Key patterns:** `aria-label` on the select, `className={styles.ghostSelect}`.
- **Cautions:** Those selects are uncontrolled (`defaultValue`); the theme select is controlled.

### Header navigation

- **Location:** `apps/web/src/ui/App.tsx:23-34`, `apps/web/src/ui/App.module.css:6-12`
- **Relevance:** Where the selector goes; `nav` is a flex row with a 28px gap.
- **Key patterns:** Plain elements inside `nav`; App owns UI state with `useState`.

### Global CSS rules in a module

- **Location:** `apps/web/src/ui/App.module.css:1-4`
- **Relevance:** How to write `:root` / `html[data-theme]` rules from a CSS Module.
- **Key patterns:** `:global(selector) { … }`.

No existing theme, token, or preference-storage implementation exists. Searched `apps/web/src` and `apps/server/src` for `localStorage|sessionStorage|preference|settings|theme|prefers-color-scheme|matchMedia|color-scheme`.

## Supporting Context

- `apps/web/index.html:6` — the fixed `theme-color` to replace; the place for the pre-paint script.
- `apps/web/src/ui/edelweiss.svg:14` — the center disc to replace with a mask.
- `apps/web/vitest.config.ts` — jsdom, no setup files.
- `apps/web/test/RunView.test.tsx:928` — depends on the `.markdown` class.
- https://developer.mozilla.org/en-US/docs/Web/CSS/color_value/light-dark — `light-dark()` and its browser support.
