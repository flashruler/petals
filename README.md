<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="EDLW/Petals" width="410">
  </picture>
</h1>

**Petals does the work. You own the result.**

Petals is a multi-model engineering workflow for [T3 Code](https://t3.codes), written as agent skills. It takes an issue from investigation to reviewed code using Claude, Codex and Gemini, and waits for your approval twice before any code is written.

This is v2. It replaces the v1 web app, which is still in the git history at commit `7daa6cb`.

## How it works

```
                      $petals
                         │
                 NEON ORCHESTRATOR
                         │
                 Assess complexity
                         │
              ┌──────────┴──────────┐
              │       /study        │
              │                     │
              │  Hydrogen · Haiku   │
              │  Luna · Opus · Sol  │
              └──────────┬──────────┘
                         │
                  Neon synthesis
                         │
              ┌──────────┴──────────┐
              │     /shape-spec     │
              │                     │
              │   Arena if needed   │
              │  Neon · Opus · Sol  │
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
              └──────────┬──────────┘
                         │
                   Final council
                 Neon · Opus · Sol
                         │
                Astra if escalated
                         │
                     APPROVED
                         │
                  Owner's brief
                         │
                 Optional delivery
```

This shows the full set of models. Smaller tiers use fewer of them, and the names follow the current [model config](skills/flow/flow.config.json).

1. **Study** investigates the issue without changing files.
2. **Shape spec** turns the findings into a plan. You approve the outline, then the full spec.
3. **Ship plan** implements each step. A different model family reviews and verifies it, with at most three rounds per step.
4. **Council** is the final blind review by two or three models, with at most two rounds.
5. **Owner's brief** tells you what changed, what departed from your spec, which decisions the models made without you, what could break, what wasn't verified and which code to read yourself.

### Parallel execution

Independent tasks with separate files and checks can run at the same time. For example:

```
             Approved specification
                       │
                Baseline checks
                       │
        ┌──────────────┼──────────────┐
        │              │              │
      Opus          Sonnet        Hydrogen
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
```

Petals picks a tier itself unless you name one:

| Tier | For | Council seats |
| --- | --- | --- |
| `quick` | Small, local changes | 2 |
| `standard` | Typical features and fixes | 2 |
| `complex` | Shared refactors, cross-layer bugs | 3 |
| `critical` | Auth, migrations, concurrency | 3, plus escalation when risk warrants it |

## Skills

`petals` is an alias for `flow`, which runs the others. Each one also works on its own.

| Skill | Purpose |
| --- | --- |
| [`petals`](skills/petals/SKILL.md) | Entry point |
| [`flow`](skills/flow/SKILL.md) | Phases, tiers and approval gates |
| [`study`](skills/study/SKILL.md) | Read-only investigation |
| [`shape-spec`](skills/shape-spec/SKILL.md) | Planning and approvals |
| [`ship-plan`](skills/ship-plan/SKILL.md) | Implementation, step review and verification |
| [`arena`](skills/arena/SKILL.md) | Compare competing designs |
| [`prove`](skills/prove/SKILL.md) | Show that a change really works |
| [`blast-radius`](skills/blast-radius/SKILL.md) | Check what else a change affects |
| [`council`](skills/council/SKILL.md) | Final multi-model review |
| [`deliver`](skills/deliver/SKILL.md) | Open a PR and watch CI |
| [`reflect`](skills/reflect/SKILL.md) | Capture lessons from a run |
| [`spec`](skills/spec/SKILL.md) | Old name for `shape-spec` |

Shared rules: [routing](skills/flow/ROUTING.md), [delegation](skills/flow/references/delegation.md), [review and YAGNI](skills/flow/references/review.md), [verification](skills/flow/references/verification.md), [spec format](skills/shape-spec/references/spec-format.md).

## Install

You need the T3 Code desktop app, Node.js 22 or newer, and the Claude, Codex and Gemini (Antigravity) providers signed in.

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
      "include_only": ["petals", "flow", "study", "shape-spec", "spec", "ship-plan", "arena", "council", "prove", "blast-radius", "deliver", "reflect"]
    }
  ]
}
```

**Claude (optional):** to stop Claude starting a skill without being asked, add it to `skillOverrides` in `settings.json`, for example `"skillOverrides": { "petals": "user-invocable-only" }`.

Start a new thread afterwards so the skills load.

## Configure models

Models, accounts, tiers and quota limits all live in [`flow.config.json`](skills/flow/flow.config.json). The provider `id`s must match your T3 Code provider instances. To upgrade a model, change its entry under `models`.

After an edit:

```sh
node skills/flow/scripts/route.mjs --validate
node skills/flow/scripts/route.mjs --summary
node --test skills/flow/scripts/route.test.mjs
```

Before each delegation, [`route.mjs`](skills/flow/scripts/route.mjs) reads your remaining quota from the local T3 app and picks an account. Accounts with 15% or less left get no new work.
