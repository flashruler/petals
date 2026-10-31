# Standards for EDLW/Petals Branding

## Mandatory Repository Instructions

No applicable AGENTS.md or CLAUDE.md files were discovered in the
current checkout or its ancestor directories during planning.

Recheck applicable instructions in the confirmed UI base before
implementation. No Agent OS standards were discovered.

## Confirmed Standards and Conventions

### package.json

- The package is named petals and is private.
- The project uses ECMAScript modules.
- Node >=22.13 is required.
- Preserve the package name.

### fcaf1c0:apps/web/src/ui/App.tsx

- The UI uses React.
- Branding is a home anchor with an accessible name.
- Preserve existing navigation behavior.
- Keep the decorative logo out of the accessible link name.

### fcaf1c0:apps/web/src/ui/App.module.css

- Header styles use CSS Modules.
- Reuse the existing brand and brandMark styling hooks.
- Keep styling changes limited to branding and necessary spacing.

### fcaf1c0:apps/web/package.json

- Existing scripts cover tests, typechecking, linting, and builds.
- Use those scripts if retained in the confirmed execution base.
- Verify actual scripts before running them.

## Recommended Implementation Patterns

- Use a local original SVG asset for scalable rendering.
- Add no dependencies for a static logo.
- Verify appearance and navigation in the rendered application.
