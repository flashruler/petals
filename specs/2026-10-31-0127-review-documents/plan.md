# Review Documents — Implementation Plan

## Objective

Let users read the proposed spec and similar Markdown documents inside
Petals, beside approval controls, without switching to T3 Code.

## Scope

### In scope

- Capture Markdown review documents produced by workflow stages.
- Retain each document's association with its run, stage, and revision.
- Serve documents through the existing Petals API.
- Display documents in a side tab on the run detail screen.
- Associate approval with the revision displayed to the user.
- Support loading, unavailable, empty, and error states.
- Preserve the existing T3 thread link.

### Out of scope

- Document editing or a general workspace file browser.
- Arbitrary HTML, PDF, image, or executable document rendering.
- Rebuilding the application from the scaffold in this checkout.
- Restoring a historical checkpoint without separate authorization.
- Changing unrelated workflow stages or approval policies.

## Acceptance Criteria

- A run awaiting spec approval exposes the complete proposed spec in Petals.
- Multiple review documents can be selected by title.
- Each document identifies its stage and revision.
- Refreshing the page retains access to captured documents.
- Requesting changes and receiving a revised spec exposes the new revision.
- Approval applies to the displayed pending revision. A stale approval is
  rejected with a refresh/review message.
- Missing documents are identified explicitly; an old revision is never
  presented as the current proposal.
- Markdown cannot execute scripts or active HTML.
- The document panel and approval controls work with keyboard navigation
  and on narrow screens.
- Existing stage results, approvals, and T3 links continue to work.
- Required checks introduce no new failures relative to the baseline.

## Constraints

- At the approved start SHA, this checkout contained only README.md,
  package.json, and .gitignore. Task 2 resolved source discovery and
  fast-forwarded this feature branch to verified application commit
  eae8d1a26fc386c9c8555113cf283c150c4ffa89. See baseline.md and source-map.md
  for the integrated source, exact file ownership, and runnable commands.
- Source discovery is authorized; restoring, switching, or replacing an
  application checkout is not implied.
- Read applicable CLAUDE.md and AGENTS.md files when source is found.
- Reuse existing storage, API, output parsing, components, and dependencies.
- The README describes a local Node/SQLite server with HTTP/SSE and a T3
  adapter. Treat this as documented intent until verified in active code.
- Keep T3 response parsing inside the existing adapter.
- Treat issue text and document content as untrusted data.
- Do not infer document content from a short verdict summary.
- Capture a stable content snapshot rather than serving arbitrary paths
  supplied by stage output.
- Preserve existing verdict compatibility; document metadata is additive.

## Verification

- Baseline checks: Task 2 must discover and record the exact test,
  type-check, lint, build, and launch commands from the active application.
  This scaffold supplies none. Missing checks must be recorded explicitly.
- Reproduction: Runtime check 1 on untouched application code. It observes
  the original review experience and panel layout; a source-code assertion
  cannot establish that the complete spec is readable beside approvals.
- Runtime platform: web. Use the application's verified launch command
  recorded in baseline.md and the shared browser tools.
- Runtime checks, performed by the orchestrator:
  1. Open a run awaiting spec approval. Attempt to read the full proposed
     spec inside Petals. Record the missing behavior before implementation;
     afterward, confirm it is readable beside approval controls.
  2. Select between two Markdown documents. Confirm titles, content, stage,
     and revision remain consistent.
  3. Refresh the run. Confirm captured documents remain available.
  4. Request changes, receive a new revision, and review it. Attempt approval
     from a stale browser view; confirm it cannot approve the newer revision.
     Refresh, review, and approve the current revision successfully.
  5. Exercise loading, no-document, and API-error states. Confirm the UI
     explains each and offers an appropriate retry or T3 link.
  6. Render Markdown containing script tags and unsafe link schemes.
     Confirm no script executes and unsafe links are not actionable.
  7. Use keyboard navigation and a narrow viewport. Confirm document
     selection, scrolling, and approval controls remain usable.
- Automated checks: exercise capture, persistence, document/run isolation,
  stale approvals, legacy verdict compatibility, and safe rendering using
  the application's established test tools.

## Execution Protocol

- Execute with $three-pass-orchestrator.
- Give each task a maximum of three implementation-and-review passes.
- Preserve sequential dependencies and file ownership below.
- Tasks 3–6 cannot begin until Task 2 resolves ownership and commands.
- Record any newly required file in the ownership map before editing it.
- Do not broaden into rebuilding Petals if active source cannot be located.
- Each task must introduce no new failures against baseline.md.
- The orchestrator runs runtime check 1 during Task 2 and all runtime checks
  after implementation.

## Task 1: Save Spec Documentation

Create specs/2026-10-31-0127-review-documents/ and save:

- plan.md — This implementation plan.
- shape.md — Scope, decisions, and context.
- standards.md — Applicable standards and repository rules.
- references.md — Verified references and their limitations.

No visuals directory is needed.

### Acceptance

- Saved files match the approved draft.

### Validation

- Confirm all four files exist and match the approved contents.

## Task 2: Baseline and Reproduce

- Depends on: Task 1.
- Worker ownership: the spec directory's baseline.md and source-map.md.
  No production files.
- Work:
  - Perform an explicit read-only source and ownership discovery check.
  - Locate the active application, record its root and Git state, and read
    its applicable repository instructions.
  - Identify how a stage produces the proposed spec: message content,
    structured output, or a workspace document.
  - Record how to capture the complete content without fetching arbitrary
    agent-supplied filesystem paths.
  - Create source-map.md with exact file paths assigned to:
    capture/storage (Task 3), API/approval contracts (Task 4), run UI and
    rendering (Task 5), and integration tests/fixtures (Task 6).
  - Record exact per-task validation commands and the launch procedure.
  - Run existing checks on untouched application code; record every failure
    or "none" in baseline.md.
  - Have the orchestrator perform runtime reproduction check 1 and retain
    evidence of the missing behavior.
  - If authoritative source is unavailable or ambiguous, report the specific
    missing source and stop before production edits. Do not accept Task 2.
- Acceptance:
  - Source, instructions, document origin, owned files, and commands are
    verified rather than inferred from a checkpoint.
  - Baseline failures are recorded and the original symptom is observed.
- Validation:
  - Inspect source-map.md for exact paths and runnable commands.
  - Execute its baseline commands and runtime check 1.

## Wave 1

### Task 3: Capture Review Documents

- Depends on: Task 2.
- Worker ownership: exact capture adapter, output contract, storage,
  migration, and capture-test files mapped to Task 3 in source-map.md.
- Work:
  - Add the smallest document representation supported by existing patterns:
    stable identity, title, Markdown content, run/stage association, revision,
    and source output identity.
  - Capture full content using the verified source mechanism.
  - Persist an immutable snapshot and reuse existing retry/deduplication
    behavior so repeated delivery does not create duplicate revisions.
  - Preserve existing status/summary processing when documents are absent.
  - Validate input and apply the application's content-size limits; define
    an explicit bounded limit if none exists.
- Acceptance:
  - Documents survive reload/restart and remain associated with the correct
    run and stage.
  - Revised content creates a distinguishable revision.
  - Legacy results still work; invalid document data is handled explicitly.
- Validation:
  - Run Task 3 commands from source-map.md.
  - Test persistence, duplicate delivery, revisions, malformed input,
    size limits, and results without documents.

## Wave 2

### Task 4: Serve Documents and Bind Approvals

- Depends on: Task 3.
- Worker ownership: exact API, API contract/client, approval handler,
  and API-test files mapped to Task 4 in source-map.md.
- Work:
  - Expose document metadata and content through existing API conventions.
  - Restrict lookups to documents belonging to the requested run.
  - Identify which document revision belongs to the pending approval.
  - Validate the reviewed revision when accepting an approval.
  - Reject stale decisions without advancing the workflow.
  - Preserve approval behavior for stages that do not require documents.
- Acceptance:
  - The API returns the correct captured content and pending revision.
  - Cross-run or missing-document lookups do not expose unrelated content.
  - Current approvals succeed; stale approvals cannot advance the run.
- Validation:
  - Run Task 4 commands from source-map.md.
  - Test document lookup, missing content, run isolation, current/stale
    approvals, and existing non-document approval behavior.

## Wave 3

### Task 5: Display the Document Side Tab

- Depends on: Task 4.
- Worker ownership: exact run-detail component, document renderer,
  styles, and UI-test files mapped to Task 5 in source-map.md.
- Work:
  - Add a Documents side tab using existing visual and component patterns.
  - Default to the current spec when an approval is pending.
  - Show document title, stage, and revision; allow document selection.
  - Render Markdown safely, with raw HTML disabled or sanitized and unsafe
    URL schemes blocked.
  - Keep approval controls accessible beside the document on wide screens
    and in a usable stacked arrangement on narrow screens.
  - Submit the reviewed revision with approval. Explain stale-revision
    responses and require review of refreshed content.
  - Provide loading, empty, unavailable, error, and retry states.
  - Preserve the T3 thread link.
- Acceptance:
  - Users can read the complete proposed spec without leaving Petals.
  - Selecting another document cannot silently approve an unread spec.
  - Keyboard access, narrow layouts, and safe rendering work.
- Validation:
  - Run Task 5 commands from source-map.md.
  - Test visible content, selection, state handling, approval revision
    submission, and safe rendering through observable behavior.

## Wave 4

### Task 6: Verify Review and Revision Behavior

- Depends on: Task 5.
- Worker ownership: exact integration-test and fixture files mapped to
  Task 6 in source-map.md, plus the spec directory's verification.md.
- Work:
  - Exercise a workflow that produces a spec, pauses for approval, receives
    requested changes, produces a revision, and accepts current approval.
  - Verify refresh persistence, multiple documents, stale approval rejection,
    and legacy stages without documents.
  - Run the recorded project checks and compare with baseline.md.
  - Record automated results and the orchestrator's runtime verification.
- Acceptance:
  - The original reproduction now succeeds.
  - All seven runtime checks pass.
  - No new failures remain against baseline.md.
- Validation:
  - Run Task 6 integration commands and the final project checks recorded
    in source-map.md.
  - The orchestrator performs runtime checks 1–7 and records their results.
