# References for Review Documents

## Similar Implementations

No complete document-viewer implementation was verified.

### Historical run detail and approval UI

- Location: Git checkpoint fcaf1c0,
  apps/web/src/ui/RunView.tsx.
- Relevance: The study inspected run details, approval controls,
  summaries, and T3 links.
- Key patterns: Potential reuse of run detail presentation and existing
  approval actions if equivalent code exists in the active application.
- Cautions: This is historical evidence, not authoritative source.
  It does not authorize restoring the checkpoint or establish current
  API, storage, or component paths.

## Supporting Context

- README.md:10 — Documented UI/server/T3 architecture.
- README.md:14–17 — Stage verdict and UI behavior.
- README.md:27–28 — Documented resume path and T3 adapter boundary.
- package.json — Scaffold runtime requirements and absence of scripts.
- Study report in this conversation — Established evidence that this
  branch initially contained a scaffold and the requested viewer needs a content
  delivery mechanism as well as UI.
- User-approved outline — Six sequential tasks, source discovery gate,
  Markdown side tab, and approval tied to the displayed revision.
- Searches inspected tracked files, manifests, local branches, and the
  historical run view. Task 2 resolved current source ownership in
  source-map.md and integrated application commit
  eae8d1a26fc386c9c8555113cf283c150c4ffa89 into this feature worktree.

## Visual References

None.
