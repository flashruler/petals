# Standards for Theme Mode Toggle

## Mandatory Repository Instructions

No `CLAUDE.md`, `AGENTS.md`, or `agent-os/` exists in this repository. No mandatory instructions apply.

## Confirmed Standards and Conventions

### `apps/web/package.json`

- Scripts: `typecheck` (`tsc --noEmit`), `lint` (`oxlint src test vite.config.ts`), `test` (`vitest run --config vitest.config.ts`), `build` (`tsc --noEmit && vite build`).
- No styling or theming dependency is installed; do not add one.

### `apps/web/tsconfig.json`

- `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`; tests live in `test/` and are type-checked.

### `apps/web/src/ui/App.module.css` (established pattern)

- All styles live in one CSS Module; element and global rules use `:global(...)` (lines 1–4).
- Selects use `.pillSelect` / `.ghostSelect` (lines 60–61).

### `apps/web/test/RunView.test.tsx` (established pattern)

- `@testing-library/react` (`render`, `screen`, `fireEvent`, `cleanup`) with vitest `describe/it/expect/vi`; network stubbed in-test.
