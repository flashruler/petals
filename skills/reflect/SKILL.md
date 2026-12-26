---
name: reflect
description: Capture recurring failures, model/routing calibration metrics, and durable workflow improvements after a task or benchmark when the user invokes $reflect. Read-only unless the user approves applying edits.
---

# Reflect

Read `~/.codex/skills/flow/flow.config.json` when calibrating model aliases, step assignments, complexity profiles, or routing behavior.

`$reflect` turns completed flows, painful bugs, or multi-provider benchmark runs into concrete, minimal improvements—without bloating rules or inventing speculative policies.

## What to analyze

Review the run log when present (`node ~/.codex/skills/flow/scripts/log-run.mjs --summary`, then `--recent`), the recent flow ledger (`ship-plan-progress.md` if present), conversation outcomes, review findings, and quota/routing behavior across four lenses:

1. **Failure & rework patterns:** Which steps needed Round 2 or Round 3? What wrong assumption caused the rework, and which earlier phase (`$study`, `$shape-spec`, `$prove`, `$blast-radius`, `$validate`) should have caught it?
2. **Model & provider calibration:** Track observed performance per step/model:
   - Unique confirmed findings caught
   - False positives or noisy objections
   - Missed defects caught later
   - Correction rounds required
   - Quota pressure / capacity-band transitions
3. **Profile & delegation efficiency:** Was the complexity profile (`quick`/`standard`/`complex`/`critical`) over- or under-provisioned? Did any delegation add latency without useful signal?
4. **Durable safeguards (Subtract before you add):** Prefer removing a confusing instruction, tightening `flow.config.json`, or adding one focused behavioral test over piling on prose rules.

## Output

Present a concise retrospective:
- **What worked well**
- **Root causes of friction / rework**
- **Model & routing calibration notes** (table of step key, model used, signal quality, recommended `flow.config.json` adjustment or "Keep")
- **Proposed concrete improvements** (exact target file—project rule/test or `~/.codex/skills/flow/*`—and minimal change)

Ask for confirmation before modifying skill files, `flow.config.json`, or repository rules unless the user explicitly requested applying the improvements directly.
