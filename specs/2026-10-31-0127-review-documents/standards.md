# Standards for Review Documents

## Mandatory Repository Instructions

No applicable CLAUDE.md or AGENTS.md files were discovered during planning.
No Agent OS standards were discovered in this checkout.

Task 2 must read applicable instructions in the authoritative source
checkout before assigning production file ownership.

## Confirmed Standards and Conventions

### README.md

The scaffold documents:

- A local Node/SQLite workflow server with its own web UI.
- HTTP/SSE communication between UI and server.
- Stage verdicts containing status and summary.
- A UI exposing workflow status, logs, and T3 links.
- A single module isolating calls to the unversioned T3 CLI.

These describe intended architecture, not verified active implementation.
Reuse corresponding active mechanisms where they exist.

### package.json

The scaffold declares:

- ECMAScript modules.
- Node >=22.13.

It defines no test, lint, build, or launch scripts. Do not invent commands;
discover them in the active application during Task 2.

## Feature Requirements and Recommended Patterns

- Treat issue text and Markdown as untrusted content.
- Render Markdown without executable HTML or unsafe link schemes.
- Retain snapshots rather than exposing arbitrary filesystem paths.
- Associate decisions with the pending document revision.
- Preserve compatibility with stages that emit no documents.
- Reuse components, persistence, validation, and test tools where possible.
- Keep changes within the approved feature and mapped file ownership.
