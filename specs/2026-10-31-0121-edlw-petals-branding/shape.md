# EDLW/Petals Branding — Shaping Notes

## Scope

Update the existing application header to show EDLW/Petals with an
original edelweiss logo. Match the accessible home-link name and
browser title to the new branding.

## Decisions

- The user approved the task outline.
- Use the exact casing and slash in EDLW/Petals.
- Use an original monochrome SVG inspired by the reference.
- Preserve the existing package name and application behavior.
- Keep the existing header styling except where sizing requires changes.
- Do not restore an entire checkpoint or build a replacement UI.
- Verify the UI-containing base during Task 2 before implementation.

## Open Questions

- Which UI-containing revision should be the execution base?
  This is a blocking prerequisite in Task 2. Execution must stop
  there if the intended base has not been supplied.

## Context

- Visuals:
  https://t3.ftcdn.net/jpg/20/84/71/84/360_F_2084718499_CoUQfHT3WSx6wgeELmAANKHGXGfMA5ua.jpg
  The reference shows outline and solid edelweiss variants.
- References: checkpoint fcaf1c0, apps/web/src/ui/App.tsx,
  App.module.css, and apps/web/index.html.
- Study findings:
  - Current HEAD 06731cb tracks only .gitignore, README.md,
    and package.json.
  - In fcaf1c0, App.tsx:25–27 contains the home label,
    flower glyph, and "petals" wordmark.
  - App.module.css:7–8 controls brand styling.
  - apps/web/index.html:7 defines the browser title.
- Product alignment:
  EDLW is the user's overarching personal stack; Petals should
  carry that identity in its header.

## Standards Applied

- package.json — preserve package identity and Node requirements.
- fcaf1c0:apps/web/src/ui/App.tsx — reuse the existing brand link.
- fcaf1c0:apps/web/src/ui/App.module.css — retain CSS Module styling.
- fcaf1c0:apps/web/package.json — use established verification scripts.
