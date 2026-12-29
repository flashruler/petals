<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="EDLW/Petals" width="410">
  </picture>
</h1>

**Petals does the work. You own the result.**

Petals is a multi-model engineering workflow for [T3 Code](https://t3.codes), written as agent skills. It takes an issue from investigation to reviewed code using Claude and Codex by default (with an optional 3-provider preset adding Gemini), and waits for your approval twice before any code is written.

This is v2. It replaces the v1 web app, which is still in the git history at commit `7daa6cb`.

## How it works

```
                      $petals
                         │
                    ORCHESTRATOR
                         │
                 Assess complexity
                         │
              ┌──────────┴──────────┐
              │       /study        │
              │                     │
              │  Haiku · Luna · Opus│
              │       Astra         │
              └──────────┬──────────┘
                         │
                     Synthesis
                         │
              ┌──────────┴──────────┐
              │     /shape-spec     │
              │                     │
              │   Arena if needed   │
              │    Opus · Astra     │
              └──────────┬──────────┘
                         │
                ◆ Outline approval
                         │
                ◆ Full spec approval
                         │
              ┌──────────┴──────────┐
              │     /ship-plan      │
              │                     │
              │  Implement          │
              │  Verify             │◄──┐
              │  Review             │   │
              │  Resolve findings ──┼───┘
              │  Validate (live QA) │
              └──────────┬──────────┘
                         │
                   Final council
                    Opus · Astra
                (+ Neon in 3-provider)
                         │
                Astra if escalated
                         │
                     APPROVED
                         │
                  Owner's brief
                         │
                 Optional delivery
```

This shows the default 2-provider setup (Claude + Codex). Smaller tiers use fewer steps, and the optional 3-provider preset adds Gemini (Neon + Hydrogen) for orchestration, fast workers, and a 3rd council seat. All assignments follow the active [model config](skills/flow/flow.config.json).

1. **Study** investigates the issue without changing files and discovers the project's runnable stack.
2. **Shape spec** turns the findings into a plan, including what simulators or services need to launch. You approve the outline, then the full spec.
3. **Ship plan** implements each step. A different model family reviews and verifies it, with at most three rounds per step.
4. **Validate** spools up the right simulators, dev servers, or local backend emulators for the repo and dispatches independent subagents to use the fix like a real consumer and try to break it.
5. **Council** is the final blind review by two or three models, with at most two rounds.
6. **Owner's brief** tells you what changed, what departed from your spec, which decisions the models made without you, what could break, what wasn't verified and which code to read yourself.

### Parallel execution

Independent tasks with separate files and checks can run at the same time. For example:

```
             Approved specification
                       │
                Baseline checks
                       │
        ┌──────────────┼──────────────┐
        │              │              │
      Opus          Sonnet          Sol
  Domain logic    UI changes    Test fixtures
        │              │              │
   Step review    Step review    Step review
        │              │              │
        └──────────────┼──────────────┘
                       │
              Integration checks
                       │
                 Final council
```

Tasks that share files, state or dependencies run one after another.

### Delivery

Petals never pushes, opens a PR or merges on its own. Ask for `deliver` when you want a PR.

## Usage

Use `/petals` in Claude and `$petals` in Codex or Gemini:

```
$petals fix the login redirect loop
$petals critical move sessions to the new auth table
$petals-solo fix the login redirect loop
```

Use `/petals-solo` (Claude) or `$petals-solo` (Codex / Gemini) — or `$petals solo ...` — when you want to keep orchestration, study, planning, implementation, step review, verification and live validation strictly on the current thread's provider family (for example, running everything on Claude while conserving Codex quota), bringing in other providers **only** for the final `$council` blind review.

Petals picks a tier itself unless you name one:

| Tier | For | Council seats (2-provider / 3-provider) |
| --- | --- | --- |
| `quick` | Small, local changes | 2 / 2 |
| `standard` | Typical features and fixes | 2 / 2 |
| `complex` | Shared refactors, cross-layer bugs | 2 / 3 |
| `critical` | Auth, migrations, concurrency | 2 / 3, plus escalation when risk warrants it |

## Skills

`petals` is an alias for `flow`, which runs the others. Each one also works on its own.

| Skill | Purpose |
| --- | --- |
| [`petals`](skills/petals/SKILL.md) | Entry point |
| [`petals-solo`](skills/petals-solo/SKILL.md) | Single-provider entry point (multi-provider final council only) |
| [`flow`](skills/flow/SKILL.md) | Phases, tiers and approval gates |
| [`study`](skills/study/SKILL.md) | Read-only investigation |
| [`shape-spec`](skills/shape-spec/SKILL.md) | Planning and approvals |
| [`ship-plan`](skills/ship-plan/SKILL.md) | Implementation, step review and verification |
| [`arena`](skills/arena/SKILL.md) | Compare competing designs |
| [`prove`](skills/prove/SKILL.md) | Show that a change really works |
| [`blast-radius`](skills/blast-radius/SKILL.md) | Check what else a change affects |
| [`validate`](skills/validate/SKILL.md) | Launch simulators/stacks and consumer-test to break it |
| [`council`](skills/council/SKILL.md) | Final multi-model review |
| [`deliver`](skills/deliver/SKILL.md) | Open a PR and watch CI |
| [`reflect`](skills/reflect/SKILL.md) | Capture lessons from a run |
| [`spec`](skills/spec/SKILL.md) | Old name for `shape-spec` |

Shared rules: [routing](skills/flow/ROUTING.md), [delegation](skills/flow/references/delegation.md), [review and YAGNI](skills/flow/references/review.md), [verification](skills/flow/references/verification.md), [validation](skills/flow/references/validation.md), [spec format](skills/shape-spec/references/spec-format.md).

## Install

You need the T3 Code desktop app, Node.js 22 or newer, and the **Claude and Codex** providers signed in (plus **Gemini / Antigravity** optionally if you want the 3-provider preset).

The skills refer to each other as `~/.codex/skills/...`, so they must be available there. From the root of this repo:

```sh
mkdir -p ~/.codex/skills ~/.claude/skills
for skill in "$PWD"/skills/*; do
  name=$(basename "$skill")
  for dir in ~/.codex/skills ~/.claude/skills; do
    if [ -e "$dir/$name" ] || [ -L "$dir/$name" ]; then
      echo "skipped $dir/$name (already exists)"
    else
      ln -s "$skill" "$dir/$name"
    fi
  done
done
```

These are links, so keep the clone where it is. If Claude uses another config directory, link into its `skills` folder instead.

**Gemini:** add this entry to `~/.gemini/config/skills.json`:

```json
{
  "entries": [
    {
      "path": "~/.codex/skills",
      "include_only": ["petals", "petals-solo", "flow", "study", "shape-spec", "spec", "ship-plan", "arena", "council", "prove", "blast-radius", "validate", "deliver", "reflect"]
    }
  ]
}
```

**Claude (optional):** to stop Claude starting a skill without being asked, add it to `skillOverrides` in `settings.json`, for example `"skillOverrides": { "petals": "user-invocable-only" }`.

Start a new thread afterwards so the skills load.

## Configure models

Models, accounts, tiers and quota limits all live in [`flow.config.json`](skills/flow/flow.config.json). The provider `id`s must match your T3 Code provider instances. To upgrade a model, change its entry under `models`.

Petals ships with **2 providers (Claude + Codex)** as the default. Ready-to-use presets live in `skills/flow/presets/`:

| Preset | Providers | Council |
| --- | --- | --- |
| [`claude-codex.json`](skills/flow/presets/claude-codex.json) *(default)* | Claude + Codex (`claudeAgent`, `codex`) | 2 seats across all tiers |
| [`claude-codex-gemini.json`](skills/flow/presets/claude-codex-gemini.json) | Claude + Codex + Gemini/Antigravity | 2 seats (`quick`/`standard`), 3 seats (`complex`/`critical`) |

To switch to the 3-provider preset:

```sh
cp skills/flow/presets/claude-codex-gemini.json skills/flow/flow.config.json
```

If you have multiple accounts for a provider (for example, separate work and personal Claude or Codex accounts), add each T3 instance ID under `providers.<family>.instances` with `"scope": "work"` or `"personal"`.

After an edit:

```sh
node skills/flow/scripts/route.mjs --validate
node skills/flow/scripts/route.mjs --summary
node --test skills/flow/scripts/*.test.mjs
```

Before each delegation, [`route.mjs`](skills/flow/scripts/route.mjs) reads your remaining quota from the local T3 app and picks an account. Accounts with 15% or less left get no new work.
