import test from 'node:test'
import assert from 'node:assert/strict'
import { route, resolveRole, capacityBand, validateConfig, summarizeConfig, FLOW_CONFIG } from './route.mjs'

const now = Date.now()

function row(instanceId, session = 80, weekly = 80) {
  return {
    instanceId,
    enabled: true,
    installed: true,
    status: 'ready',
    auth: { status: 'authenticated' },
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: ['session', 'weekly'].map((kind, i) => ({
        kind,
        usedPercent: 100 - [session, weekly][i],
        resetsAt: new Date(now + 60000).toISOString(),
      })),
    },
  }
}

function antigravityRow(geminiSession = 90, geminiWeekly = 85, includeThirdParty = true) {
  const windows = [
    {
      id: 'gemini-5h',
      kind: 'session',
      label: 'Session',
      usedPercent: 100 - geminiSession,
      resetsAt: new Date(now + 60000).toISOString(),
    },
    {
      id: 'gemini-weekly',
      kind: 'weekly',
      label: 'Weekly',
      usedPercent: 100 - geminiWeekly,
      resetsAt: new Date(now + 600000).toISOString(),
    },
  ]
  if (includeThirdParty) {
    windows.push(
      { id: '3p-5h', kind: 'session', label: 'Claude and GPT session', usedPercent: 0 },
      { id: '3p-weekly', kind: 'weekly', label: 'Claude and GPT weekly', usedPercent: 0 },
    )
  }
  return {
    instanceId: 'antigravity',
    enabled: true,
    installed: true,
    status: 'ready',
    auth: { status: 'authenticated' },
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows,
    },
  }
}

const pick = (rows, parent = 'codex', mode = 'auto', opts = {}, cfg = FLOW_CONFIG) =>
  route(rows, parent, mode, now, opts, cfg).targets

test('independent routing and weekly bottleneck', () => {
  const rows = [
    row('codex', 7),
    row('codex_personal'),
    row('claudeAgent', 95, 35),
    row('claudeAgent_claude_work'),
    antigravityRow(95, 90),
  ]
  assert.deepEqual(pick(rows), {
    codex: 'codex_personal',
    claude: 'claudeAgent_claude_work',
    gemini: 'antigravity',
  })
  assert.equal(pick(rows, 'codex', 'work-only').codex, null)
  assert.equal(pick(rows, 'codex', 'work-only').gemini, null)
  assert.equal(pick(rows, 'codex', 'personal-only').claude, 'claudeAgent')
  assert.equal(pick(rows, 'codex', 'personal-only').gemini, null)
})

test('parent preference and ten point boundary', () => {
  for (const [delta, target] of [[9, 'codex_personal'], [10, 'codex']]) {
    assert.equal(
      pick([row('codex'), row('codex_personal', 80 - delta)], 'codex_personal').codex,
      target,
    )
  }
})

test('bad data, expired window and stale snapshot cannot displace reserve', () => {
  for (const change of [
    p => { p.enabled = false },
    p => { p.usageLimits.checkedAt = new Date(now - 1200001).toISOString() },
    p => { p.usageLimits.windows.pop() },
    p => { p.usageLimits.windows[0].usedPercent = null },
    p => { p.usageLimits.windows[0].resetsAt = new Date(now).toISOString() },
  ]) {
    const work = row('codex')
    change(work)
    assert.equal(pick([work, row('codex_personal', 90, 15)]).codex, null)
  }
})

test('unknown parent or mode fails closed', () => {
  assert.throws(() => pick([], 'other'))
  assert.throws(() => pick([], 'codex', 'other'))
})

test('unused sessions may have no reset while weekly limits still apply', () => {
  for (const reset of [null, undefined]) {
    const p = row('claudeAgent', 100, 96)
    p.usageLimits.windows[0].resetsAt = reset
    const result = route([p, row('claudeAgent_claude_work', 100, 81)], 'codex', 'auto', now)
    assert.equal(result.targets.claude, 'claudeAgent')
    assert.equal(result.accounts.claudeAgent.remaining, 96)
    assert.equal(result.accounts.claudeAgent.sessionReset, null)
    p.usageLimits.windows[1].usedPercent = 85
    assert.equal(pick([p]).claude, null)
  }
})

test('missing resets for used sessions or weekly windows and invalid resets fail closed', () => {
  for (const [index, used, reset] of [
    [0, 1, null],
    [1, 0, null],
    [0, 0, 'bad'],
    [0, 0, new Date(now).toISOString()],
  ]) {
    const p = row('claudeAgent', 100, 100)
    Object.assign(p.usageLimits.windows[index], { usedPercent: used, resetsAt: reset })
    assert.equal(pick([p]).claude, null)
  }
})

test('antigravity parses gemini pool separately from third-party windows', () => {
  const ag = antigravityRow(100, 72, true)
  const result = route(
    [row('codex', 60, 60), row('codex_personal', 85, 80), row('claudeAgent', 90, 84), row('claudeAgent_claude_work', 100, 74), ag],
    'antigravity',
    'auto',
    now,
  )
  assert.deepEqual(result.targets, {
    codex: 'codex_personal',
    claude: 'claudeAgent',
    gemini: 'antigravity',
  })
  assert.equal(result.accounts.antigravity.remaining, 72)
  assert.equal(result.accounts.antigravity.pool, 'gemini')
  assert.equal(result.bands.gemini, 'normal')
})

test('antigravity fails closed when gemini windows are missing or reserve is hit', () => {
  const only3p = antigravityRow(90, 90, true)
  only3p.usageLimits.windows = only3p.usageLimits.windows.filter(w => w.id.startsWith('3p-'))
  assert.equal(pick([only3p], 'antigravity').gemini, null)

  assert.equal(pick([antigravityRow(80, 15, true)], 'antigravity').gemini, null)
  assert.equal(pick([antigravityRow(80, 16, true)], 'antigravity').gemini, 'antigravity')
})

test('shared provider is excluded from scoped account modes unless explicitly allowed', () => {
  const rows = [row('codex', 80, 80), row('claudeAgent_claude_work', 80, 80), antigravityRow(95, 95)]
  const workOnly = route(rows, 'antigravity', 'work-only', now)
  assert.equal(workOnly.targets.gemini, null)
  assert.equal(workOnly.accounts.antigravity.skip, 'unclassified-for-account-mode')

  const allowed = route(rows, 'antigravity', 'work-only', now, { allowSharedInAccountMode: true })
  assert.equal(allowed.targets.gemini, 'antigravity')
})

test('capacity bands map remaining percentages accurately', () => {
  assert.equal(capacityBand(80), 'normal')
  assert.equal(capacityBand(51), 'normal')
  assert.equal(capacityBand(50), 'efficient')
  assert.equal(capacityBand(31), 'efficient')
  assert.equal(capacityBand(30), 'conserve')
  assert.equal(capacityBand(16), 'conserve')
  assert.equal(capacityBand(15), 'reserve')
  assert.equal(capacityBand(0), 'reserve')
})

test('role resolution maps provider options, respects independence and handles constrained codex', () => {
  const rows = [
    row('codex', 20, 20),
    row('codex_personal', 10, 10),
    row('claudeAgent', 85, 85),
    row('claudeAgent_claude_work', 70, 70),
    antigravityRow(90, 90),
  ]
  const res = route(rows, 'antigravity', 'auto', now)

  const mech = resolveRole(res, 'mechanical')
  assert.equal(mech.providerInstanceId, 'claudeAgent')
  assert.equal(mech.model, 'claude-haiku-5-5')
  assert.deepEqual(mech.options, { effort: 'medium' })
  assert.equal(mech.fallbackUsed, true)

  const rev = resolveRole(res, 'step_reviewer', { excludeFamilies: ['claude'] })
  assert.equal(rev.providerInstanceId, 'codex')
  assert.equal(rev.model, 'gpt-6.2-sol')
  assert.deepEqual(rev.options, { reasoningEffort: 'medium' })
  assert.equal(rev.fallbackUsed, false)

  const ver = resolveRole(res, 'verifier', { excludeFamilies: ['gemini'] })
  assert.equal(ver.providerInstanceId, 'claudeAgent')
  assert.equal(ver.model, 'claude-haiku-5-5')
  assert.equal(ver.fallbackUsed, true)

  const deepOrch = resolveRole(res, 'orchestrator', { tier: 'deep' })
  assert.equal(deepOrch.providerInstanceId, 'antigravity')
  assert.equal(deepOrch.model, 'gemini-4-neon')
  assert.deepEqual(deepOrch.options, { thought_level: 'xhigh' })

  const noCodex = route(
    [row('codex', 10, 10), row('codex_personal', 10, 10), row('claudeAgent', 90, 90), antigravityRow(90, 90)],
    'antigravity',
    'auto',
    now,
  )
  const esc = resolveRole(noCodex, 'escalation')
  assert.equal(esc.providerInstanceId, null)
  assert.match(esc.unavailableReason, /gpt-6\.3-astra:family-unavailable/)
})

test('custom future config swaps providers and models with zero router code changes', () => {
  const futureCfg = {
    $schema_version: 3,
    routing: {
      defaultMode: 'auto',
      reserveMaxInclusive: 15,
      conserveMaxInclusive: 30,
      efficientMaxInclusive: 50,
      accountSwitchDelta: 10,
      maxSnapshotAgeMinutes: 20,
      excludeSharedFromScopedModes: true,
    },
    providers: {
      alpha: { effortOption: 'thinking', quotaPool: 'default', instances: [{ id: 'alpha_main', scope: 'shared' }] },
      beta: { effortOption: 'effort', quotaPool: 'default', instances: [{ id: 'beta_work', scope: 'work' }] },
    },
    models: {
      planner: { family: 'alpha', id: 'gemini-5-nova', label: 'Gemini 5 Nova' },
      builder: { family: 'beta', id: 'claude-opus-6', label: 'Claude Opus 6' },
    },
    steps: {
      orchestrator: { phase: 'flow', taskRole: 'general', primary: { model: 'planner', effort: 'high' }, alternatives: [] },
      implementer_complex: { phase: 'ship-plan', taskRole: 'implementation', primary: { model: 'builder', effort: 'high' }, alternatives: [] },
    },
    profiles: {
      default: 'standard',
      tiers: {
        standard: {
          study: { steps: [] },
          shipPlan: { defaultImplementer: 'implementer_complex' },
          council: { seats: [] },
        },
      },
    },
  }
  assert.equal(validateConfig(futureCfg), true)
  const res = route(
    [row('alpha_main', 90, 90), row('beta_work', 80, 80)],
    'alpha_main',
    'auto',
    now,
    { role: 'implementer_complex' },
    futureCfg,
  )
  assert.equal(res.resolved.providerInstanceId, 'beta_work')
  assert.equal(res.resolved.model, 'claude-opus-6')
  assert.deepEqual(res.resolved.options, { effort: 'high' })
  assert.match(summarizeConfig(futureCfg), /gemini-5-nova/)
})

test('validateConfig rejects broken model alias or unknown profile step', () => {
  const badModel = structuredClone(FLOW_CONFIG)
  badModel.steps.explorer.primary.model = 'nonexistent_alias'
  assert.throws(() => validateConfig(badModel), /unknown model alias/)

  const badProfile = structuredClone(FLOW_CONFIG)
  badProfile.profiles.tiers.quick.council.seats.push('ghost_seat')
  assert.throws(() => validateConfig(badProfile), /unknown step/)
})
