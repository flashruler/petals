# Grant Ship Passes — Shaping Notes

## Scope

Let the user give an exhausted ship task more implementation passes from Petals. Today they must do it by hand in T3. The grant re-opens the finished Ship stage, resumes the three-pass orchestrator in the same T3 thread with a raised budget for that task, and Petals tracks the round like the original Ship run.

## Decisions

- Grants are allowed only after Ship has finished (run `succeeded`) and only for tasks whose latest progress is `exhausted`.
- A new `ship.passes_granted` event re-opens the run: the projection moves the run, Ship stage and action back to running or in progress. `drive` re-runs `runShip`, which scopes its idempotency keys by round (`:round-N`, N ≥ 1) and sends a resume prompt. Round 0 is unchanged so existing runs and their keys stay valid.
- Petals does not write the progress file. The resume prompt tells the orchestrator the new budget, and the orchestrator updates its own `pass P of M` line.
- `taskProgressSchema` gains `budget` (default 3) and loses `max(3)`, so stored events still parse.
- The `three-pass-orchestrator` skill is edited so the budget defaults to three but can be raised by a user grant. The file is outside git, so a `.bak` copy is kept.
- The grant amount is limited to 1–10 per click.
- The UI shows the control inline on the exhausted row and follows the existing approve flow (lock, submit, refetch).
- The fake runtime gets an opt-in `PETALS_FAKE_EXHAUSTED=1` mode, so runtime checks can show the control without T3.

## Open Questions

- Whether the real orchestrator follows a raised budget and resumes cleanly can only be proven by a live T3 run. The fake runtime cannot show it. Check it once by hand on `petals-sandbox` after shipping.

## Context

- **Visuals:** the user's screenshot of the Ship plan card with Tasks 1–5 Accepted at pass 2 of 3 and Task 6 Exhausted at pass 3 of 3 (Petals T3 attachment; not copied).
- **References:** `packages/engine/src/index.ts` (`runShip` ~1123, `drive` ~1633, `approve` ~1743, `resumeAll` ~1888), `packages/engine/src/project.ts`, `apps/server/src/app.ts:316`, `apps/web/src/ui/RunView.tsx:283,1186`, `apps/web/src/api.ts:58`, `apps/server/src/runtime/fake.ts:301`.
- **Study findings:**
  - The 3-pass cap is a written rule in `~/.codex/skills/three-pass-orchestrator/SKILL.md:14,26,34,44`.
  - Petals only displays progress:
    - the parser regex hardcodes `of 3` at `apps/server/src/t3/index.ts:266`;
    - the schema caps `pass` at 3 at `packages/contracts/src/index.ts:121`;
    - the label hardcodes "of 3" at `apps/web/src/ui/RunView.tsx:1191`.
  - Ship success ignores task status (`packages/engine/src/index.ts:1343-1348`).
  - The approval route can't be reused; it only accepts approval actions.
- **Product alignment:** N/A (no product docs).

## Standards Applied

- `apps/*/package.json`, `packages/*/package.json` — the typecheck, lint and test scripts used for validation.
- Established engine patterns: append-only events, idempotency keys, and the approve-style append guard.
- `README.md` Fake runtime section — fake modes are opt-in env flags and documented there.
