# EDLW/Petals Branding — Implementation Plan

## Objective

Display EDLW/Petals in the application header beside an original
edelweiss logo inspired by the supplied reference.

## Scope

### In scope

- Replace the header flower glyph with a local edelweiss SVG.
- Display the exact name EDLW/Petals.
- Update the home link's accessible name and browser title.
- Verify desktop and narrow-screen rendering.

### Out of scope

- Building a new UI or importing unrelated checkpoint changes.
- Renaming packages or changing server behavior.
- Broader redesign, favicon changes, or copying the stock artwork.

## Acceptance Criteria

- The header displays EDLW/Petals beside a recognizable edelweiss.
- The home link is named "EDLW/Petals home" and still navigates home.
- The decorative logo does not duplicate the accessible link name.
- The browser title is EDLW/Petals.
- Branding and navigation remain readable without overlap at
  desktop and 375px viewport widths.
- No new check failures compared with the recorded baseline.

## Constraints

- Current HEAD, 06731cb, has no UI implementation.
- Checkpoint fcaf1c0 supplies research references, not authorization
  to restore its entire contents.
- Task 2 must establish the intended UI-containing base before
  implementation. If unavailable, stop and request that base.
- Read applicable AGENTS.md and CLAUDE.md instructions in that base.
- Preserve existing React, CSS Module, and navigation patterns.
- Add no dependencies.

## Verification

- Baseline checks: on the confirmed UI base, verify its scripts,
  then run:
  - pnpm --filter @petals/web test
  - pnpm --filter @petals/web typecheck
  - pnpm --filter @petals/web lint
  - pnpm --filter @petals/web build
  These commands are defined in checkpoint fcaf1c0. If the intended
  base differs, record and use its actual equivalent commands.
- Reproduction: runtime check 1. The logo's visual identity requires
  rendered inspection. Before modification, record a screenshot
  showing the flower glyph and "petals" header. Do not add a test
  that merely inspects SVG markup or CSS.
- Runtime launch: use the confirmed base's documented setup and
  development command; checkpoint fcaf1c0 defines root `pnpm dev`.
  Use browser automation supported by the execution environment.
- Runtime checks:
  1. Open the home screen at desktop width. Before modification,
     observe the flower glyph and "petals"; after modification,
     observe an edelweiss and the exact text EDLW/Petals.
  2. Inspect the browser title and accessible link name:
     EDLW/Petals and EDLW/Petals home respectively.
  3. Navigate away using an existing navigation link, then activate
     the brand link. Confirm it returns home.
  4. Repeat header inspection at 375px width. Confirm no clipping,
     overlap, or loss of navigation access.

## Execution Protocol

- Execute with $three-pass-orchestrator.
- Give each task a maximum of three implementation-and-review passes.
- Preserve dependencies and file ownership.
- Run tasks sequentially; this change has no independent work streams.
- Validate each task before releasing dependent work.
- The orchestrator runs the baseline runtime reproduction during
  Task 2 and all runtime checks after implementation.

## Task 1: Save Spec Documentation

Create specs/2026-10-31-0121-edlw-petals-branding/ and save:

- plan.md — this implementation plan.
- shape.md — scope, decisions, and context.
- standards.md — applicable rules and conventions.
- references.md — source and visual references.

No visuals directory is needed; the reference remains an external URL.

### Acceptance

The saved files match the approved draft.

### Validation

Confirm all four files exist and contain the approved content.

## Task 2: Baseline and Reproduce

- Depends on: Task 1.
- Worker ownership:
  specs/2026-10-31-0121-edlw-petals-branding/baseline.md.
- Work:
  - Check whether a UI-containing base has been supplied.
  - Verify the intended base, applicable instructions, scripts,
    setup requirements, and the Task 3 paths.
  - If the UI is absent, record the prerequisite and stop. Do not
    restore checkpoint code or scaffold a replacement application.
  - On the intended base, run the baseline checks on untouched
    production code and record all failures or "none".
  - Have the orchestrator perform runtime check 1 and record the
    screenshot location and observed symptom.
  - Change no production code and add no reproduction test.
- Acceptance:
  - The intended base is established.
  - baseline.md records commands, results, and reproduction evidence.
  - The existing flower glyph and "petals" header have been observed.
  - Missing code or setup failures alone do not satisfy reproduction.
- Validation:
  Run the baseline commands in Verification and inspect the
  baseline screenshot. Task 3 remains blocked until accepted.

## Wave 1

### Task 3: Update Branding

- Depends on: Task 2.
- Worker ownership:
  - apps/web/src/ui/App.tsx
  - apps/web/src/ui/App.module.css
  - apps/web/index.html
  - apps/web/src/ui/edelweiss.svg (new)
- Work:
  - Create a simple original monochrome edelweiss SVG inspired by
    the reference's pointed petals and clustered center.
  - Import it as a local asset using the existing build conventions.
  - Replace the flower glyph and display EDLW/Petals.
  - Set the brand link's accessible name to EDLW/Petals home.
  - Make the logo decorative with empty alternative text.
  - Set the browser title to EDLW/Petals.
  - Adjust logo dimensions and header spacing only as necessary.
  - Preserve existing colors, navigation, and home-link behavior.
- Acceptance:
  - All feature acceptance criteria are satisfied.
  - Runtime check 1 now shows the requested branding.
  - All four runtime checks pass.
  - No new failures compared with baseline.md.
- Validation:
  Repeat the baseline test, typecheck, lint, and build commands.
  The orchestrator then performs all runtime checks and records
  the results in the execution report.
