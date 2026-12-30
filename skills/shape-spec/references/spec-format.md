# Shape Spec Format

Adapt task numbering and waves to the work. Keep the approved plan self-contained.

## Folder layout

Use the spec root selected by the repository profile:

```text
{spec-root}/YYYY-MM-DD-HHMM-{feature-slug}/
├── plan.md
├── shape.md
├── standards.md
├── references.md
└── visuals/
```

Include `visuals/` in Task 1 only when there are files to copy. When visuals are URLs or external attachments that should not be copied, record them in `shape.md` and `references.md` instead.

## Plan structure

`plan.md` must begin with the objective, complexity profile, scope boundaries, acceptance criteria, and important constraints. Then use this task structure:

```markdown
# {Feature Name} — Implementation Plan

## Objective

[User-visible outcome]

## Complexity Profile

- **Profile:** `{quick | standard | complex | critical}`
- **Escalation triggers present:** [List any triggers from flow.config.json, or "None"]

## Scope

### In scope

- [Included behavior]

### Out of scope

- [Explicit boundary]

## Acceptance Criteria

- [Observable completion condition]

## Constraints

- [Relevant product, technical, safety, or repository constraint]

## Verification

- **Baseline checks** — [Commands that establish the starting state and any existing failures]
- **Reproduction** — [Observable failing behavior on unchanged code and expected result after the fix. For new features, show the current gap. For a refactor, characterize behavior to preserve. Omit when irrelevant.]
- **Behavioral proof (`$prove`)** — [Direct observable evidence proving the change works against real artifacts]
- **Affected workflows (`$blast-radius`)** — [Most consequential adjacent behavior to preserve and the executable check that would catch a regression, when relevant]
- **Live consumer validation (`$validate`)** — [Backing backend/cloud simulators to start (if any), affected consumer surfaces to launch (e.g., iOS Simulator, Android Emulator, web frontend, desktop, API, CLI), realistic user journeys, and adversarial "try to break it" probes — or explicit `NOT APPLICABLE` reason]

## Execution Protocol

- Execute this plan with `$ship-plan` (Claude Code uses `/ship-plan`).
- Route each task's implementer by its complexity tier via `~/.codex/skills/flow/flow.config.json` and `route.mjs`.
- Give each task up to three implementation-and-review rounds. Stop as soon as the independent reviewer approves and all required task checks pass.
- Require independent behavioral verification (`$prove` / `$blast-radius`), live consumer & adversarial runtime validation (`$validate`) when a runnable surface is affected, and final `$council` sign-off (max 2 rounds: blind Round 1 → scoped Round 2, with P0/P1 blocking bar and 2-of-3 split triage) for the integrated result.
- Preserve the dependency waves and file-ownership boundaries below.

## Task 1: Save Spec Documentation

- **Complexity tier:** `mechanical`
- **Worker ownership:** `{spec-path}/`

Create `{spec-path}/` and save the approved planning artifacts:

- `plan.md` — This implementation plan
- `shape.md` — Scope, decisions, and context
- `standards.md` — Applicable standards and repository rules
- `references.md` — Similar implementations and useful source paths
- `visuals/` — Visual files to copy, when any

### Acceptance

- The saved files match the approved draft.

### Validation

- Confirm every required file exists and contains the approved content.

## Task 2: Baseline and Reproduce

- **Depends on:** Task 1
- **Complexity tier:** `routine`
- **Worker ownership:** `{spec-path}/baseline.md` and exact test file paths (`path/to/suite.test.ts`, ...)
- **Work:** Record baseline results on unchanged production code. Demonstrate the reported behavior with a behavioral test or runtime check. Capture the cause of any expected failure. Leave production code unchanged.
- **Reproduction tests:** [Exact permanent test file path and behavior covered for each case. If a temporary harness is needed, say why and name the exact permanent suite each case ends up in. Fix tasks add that coverage in their own suites and leave the harness alone; `$ship-plan` deletes it during test cleanup. Never leave the choice as "keep or fold".]
- **Acceptance:** The initial state is recorded. For a bug, the check fails for the reported reason. For a new feature, record the missing behavior. For a refactor, the characterization check passes.
- **Validation:** [Exact runnable command(s) or runtime steps and expected output]

## Wave 1

### Task 3: {Verifiable outcome}

- **Depends on:** Task 2
- **Complexity tier:** `{mechanical | routine | scoped | complex | critical}`
- **Worker ownership:** [Exact repo-relative file paths for existing edits, new files, and test suites — never vague area labels like "store" or "corresponding tests"]
- **Work:** [Smallest sufficient change with settled contracts: exact store/API signatures, type or modality mappings, state transitions, edge-case/failure guards, and invariants so a fresh implementer does not have to invent architecture]
- **Acceptance:** [Observable result and any behavior that must remain unchanged]
- **Validation:** [Required on every task: exact runnable command(s) or concrete runtime check and expected result]
```

Use Task 2 for behavior changes and when a baseline is needed. Omit it for documentation-only or other work with no relevant baseline. Renumber tasks and update dependencies accordingly. Repeat the task format only as needed. Resolve uncertain ownership before editing.

Name the task that must turn each expected failing check green. Until then, distinguish that specific failure from new regressions. For a runtime reproduction, capture initial evidence before the baseline review and repeat the check after the fix. Require no new failures and run integrated checks before final council approval.

## Shaping notes

Use this structure for `shape.md`:

```markdown
# {Feature Name} — Shaping Notes

## Scope

[What is being built and the expected outcome]

## Decisions

- [Confirmed decision]
- [Constraint or requirement]

## Tradeoffs and Alternatives

- [Summary of `$arena` proposals or design interrogation outcomes, or "Single straightforward approach"]

## Open Questions

- [Only unresolved questions that can safely remain for execution, or "None"]

## Context

- **Visuals:** [Paths, links, or "None"]
- **References:** [Code references studied]
- **Study findings:** [Revision if known, diagnosis or gap, key evidence, counterevidence and remaining uncertainty, if studied]
- **Product alignment:** [Relevant goals and constraints, or "N/A"]

## Standards Applied

- `{source or standard identifier}` — [Why it applies]
```

## Standards

For `standards.md`:

- When confirmed Agent OS standard files exist, include their full content under headings that preserve their standard identifiers and source paths.
- Without Agent OS, include the relevant rules or concise excerpts from repository sources under headings that cite the source path. Do not copy entire large general-purpose files when most content is unrelated.
- Separate mandatory repository instructions from recommended patterns.
- If no local standards are discoverable, state that explicitly and list the project configuration or established code patterns used to inform the plan.

```markdown
# Standards for {Feature Name}

## Mandatory Repository Instructions

### `{source path}`

[Relevant rules]

## Confirmed Standards and Conventions

### `{standard identifier or source path}`

[Full Agent OS standard or relevant repository guidance]
```

## References

Use this structure for `references.md`:

```markdown
# References for {Feature Name}

## Similar Implementations

### {Reference name}

- **Location:** `{path}`
- **Relevance:** [Why it informs this work]
- **Key patterns:** [What to reuse]
- **Cautions:** [Differences or risks, if any]

## Supporting Context

- `{path or URL}` — [How it informed the plan]
```

If no similar implementation exists, say so and record the searches or areas inspected. Never invent references.

## Full-draft presentation

Show each proposed Markdown file in full in its own fenced block and list visual files or external references. Explain that execution saves the approved draft first, routes tasks by complexity tier with up to three reviewed rounds per task (early acceptance on first pass), verifies behavior independently (`$prove` / `$blast-radius`), runs live consumer & adversarial runtime validation (`$validate`) across affected surfaces, and finishes with bounded final `$council` review (max 2 rounds with a P0/P1 blocking bar and 2-of-3 split triage). Follow the planning skill's standalone or full-flow approval rules.
