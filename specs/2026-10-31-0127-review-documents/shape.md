# Review Documents — Shaping Notes

## Scope

Display proposed specs and similar Markdown documents inside Petals,
beside approval controls, with a reliable association between the document
revision reviewed and the approval submitted.

## Decisions

- The user approved the sequential six-task outline.
- Use a Documents side tab within the run detail screen.
- Start with read-only Markdown documents.
- Capture complete content as a stable snapshot associated with a run,
  stage, and revision.
- Preserve T3 links and existing non-document approval behavior.
- Reuse the active application's conventions and dependencies.
- Locate authoritative source before production changes; the scaffold
  alone is insufficient.
- Do not restore historical application snapshots without authorization.
- Source discovery, ownership mapping, and baseline reproduction are
  explicit Task 2 gates.
- No question tool is used, as requested by the user.

## Open Questions

The Task 2 source-discovery questions are resolved:

- Authoritative source was found in /Users/jaybuens/dev/petals and integrated
  into this feature worktree at eae8d1a26fc386c9c8555113cf283c150c4ffa89.
- The complete proposed draft is in the final assistant replyText; no file
  lookup is needed. This was verified on one observed spec turn.
- Exact owned files and validation commands are recorded in source-map.md.
- Existing receipt identity is recorded in source-map.md. Binding an approval
  to the reviewed document revision remains implementation work in Task 4,
  not a source-discovery blocker.

See baseline.md for the successful runtime reproduction and its limitations.

## Context

- Visuals: None supplied or created. Follow the existing run-detail design.
- References: README.md, package.json, and historical checkpoint fcaf1c0's
  apps/web/src/ui/RunView.tsx.
- Study findings: README.md:14–17 describes verdict summaries, logs, and
  T3 links without a document-content contract. At the start SHA the branch contained
  only a scaffold; Task 2 subsequently integrated the verified application. The inspected historical RunView has approval controls
  and a T3 link, but no document viewer.
- Product alignment: Reduce switching between Petals and T3 Code during
  review while preserving existing workflow behavior.

## Standards Applied

- README.md:10 — Documented local server and HTTP/SSE architecture.
- README.md:14–17 — Preserve existing verdict and workflow behavior.
- README.md:28 — Keep T3 calls and parsing within one adapter.
- package.json — ESM and Node >=22.13 in the scaffold; verify active source.
- Active repository instructions — Discover and apply in Task 2.
