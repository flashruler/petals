import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { route, routeWithRefresh, resolveRole, capacityBand, validateConfig, summarizeConfig, loadConfig, FLOW_CONFIG } from './route.mjs'

const now = Date.now()

const PRESET_TWO = loadConfig(fileURLToPath(new URL('../presets/claude-codex.json', import.meta.url)))
const PRESET_THREE = loadConfig(fileURLToPath(new URL('../presets/claude-codex-gemini.json', import.meta.url)))

const MULTI_ACCOUNT_CONFIG = structuredClone(PRESET_THREE)
MULTI_ACCOUNT_CONFIG.providers.claude.instances = [
  { id: 'claudeAgent_claude_work', scope: 'work' },
  { id: 'claudeAgent', scope: 'personal' },
]
MULTI_ACCOUNT_CONFIG.providers.codex.instances = [
  { id: 'codex', scope: 'work' },
  { id: 'codex_personal', scope: 'personal' },
]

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

const pick = (rows, parent = 'codex', mode = 'auto', opts = {}, cfg = MULTI_ACCOUNT_CONFIG) =>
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
    const result = route([p, row('claudeAgent_claude_work', 100, 81)], 'codex', 'auto', now, {}, MULTI_ACCOUNT_CONFIG)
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
    {},
    MULTI_ACCOUNT_CONFIG,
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
  const workOnly = route(rows, 'antigravity', 'work-only', now, {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(workOnly.targets.gemini, null)
  assert.equal(workOnly.accounts.antigravity.skip, 'unclassified-for-account-mode')

  const allowed = route(rows, 'antigravity', 'work-only', now, { allowSharedInAccountMode: true }, MULTI_ACCOUNT_CONFIG)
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
  const res = route(rows, 'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG)

  const mech = resolveRole(res, 'mechanical', {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(mech.providerInstanceId, 'claudeAgent')
  assert.equal(mech.model, 'claude-haiku-5-5')
  assert.deepEqual(mech.options, { effort: 'medium' })
  assert.equal(mech.fallbackUsed, true)

  const rev = resolveRole(res, 'step_reviewer', { excludeFamilies: ['claude'] }, MULTI_ACCOUNT_CONFIG)
  assert.equal(rev.providerInstanceId, 'codex')
  assert.equal(rev.model, 'gpt-6.3-astra')
  assert.deepEqual(rev.options, { reasoningEffort: 'medium' })
  assert.equal(rev.fallbackUsed, false)

  const ver = resolveRole(res, 'verifier', { excludeFamilies: ['gemini'] }, MULTI_ACCOUNT_CONFIG)
  assert.equal(ver.providerInstanceId, 'claudeAgent')
  assert.equal(ver.model, 'claude-haiku-5-5')
  assert.equal(ver.fallbackUsed, true)

  const deepOrch = resolveRole(res, 'orchestrator', { tier: 'deep' }, MULTI_ACCOUNT_CONFIG)
  assert.equal(deepOrch.providerInstanceId, 'antigravity')
  assert.equal(deepOrch.model, 'gemini-4-neon')
  assert.deepEqual(deepOrch.options, { thought_level: 'xhigh' })

  const noCodex = route(
    [row('codex', 10, 10), row('codex_personal', 10, 10), row('claudeAgent', 90, 90), antigravityRow(90, 90)],
    'antigravity',
    'auto',
    now,
    {},
    MULTI_ACCOUNT_CONFIG,
  )
  const esc = resolveRole(noCodex, 'escalation', {}, MULTI_ACCOUNT_CONFIG)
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

test('stale, expired-window, and missing snapshots surface refresh diagnostics without bypassing fail-closed safety', () => {
  const staleWork = row('codex', 90, 80)
  staleWork.usageLimits.checkedAt = new Date(now - 25 * 60000).toISOString()
  const stalePersonal = row('codex_personal', 95, 70)
  stalePersonal.usageLimits.checkedAt = new Date(now - 30 * 60000).toISOString()

  const staleRes = route(
    [staleWork, stalePersonal, row('claudeAgent', 85, 85), antigravityRow(90, 90)],
    'antigravity',
    'auto',
    now,
    { role: 'council_correctness' },
    MULTI_ACCOUNT_CONFIG,
  )
  assert.equal(staleRes.targets.codex, null)
  assert.equal(staleRes.needsRefresh, true)
  assert.deepEqual(staleRes.refreshableFamilies, ['codex'])
  assert.equal(staleRes.accounts.codex.skip, 'stale')
  assert.equal(staleRes.accounts.codex.ageMinutes, 25)
  assert.match(staleRes.resolved.unavailableReason, /gpt-6\.3-astra:family-unavailable \(stale\)/)

  // Stale unrelated family does not trigger needsRefresh for a role that does not use it
  const unrelatedStale = route(
    [staleWork, stalePersonal, row('claudeAgent', 85, 85), antigravityRow(90, 90)],
    'antigravity',
    'auto',
    now,
    { role: 'council_lead' },
    MULTI_ACCOUNT_CONFIG,
  )
  assert.equal(unrelatedStale.resolved.providerInstanceId, 'antigravity')
  assert.equal(unrelatedStale.needsRefresh, undefined)

  // Expired window and missing snapshot on healthy authenticated providers are marked refreshable
  const expiredCodex = row('codex', 90, 80)
  expiredCodex.usageLimits.windows[0].resetsAt = new Date(now - 1000).toISOString()
  const missingSnap = row('codex_personal', 90, 80)
  delete missingSnap.usageLimits
  const expRes = route([expiredCodex, missingSnap, antigravityRow(90, 90)], 'antigravity', 'auto', now, {
    role: 'council_correctness',
  }, MULTI_ACCOUNT_CONFIG)
  assert.equal(expRes.targets.codex, null)
  assert.equal(expRes.needsRefresh, true)
  assert.equal(expRes.accounts.codex.skip, 'expired window')
  assert.equal(expRes.accounts.codex_personal.skip, 'missing snapshot')

  // Out-of-scope stale instance does not request refresh in scoped mode
  const scopedRes = route([row('codex', 80, 80), stalePersonal, antigravityRow(90, 90)], 'codex', 'work-only', now, {
    role: 'council_correctness',
  }, MULTI_ACCOUNT_CONFIG)
  assert.equal(scopedRes.targets.codex, 'codex')
  assert.equal(scopedRes.needsRefresh, undefined)
})

test('routeWithRefresh auto-refreshes once on stale snapshot and recovers council_correctness', async () => {
  const staleWork = row('codex', 96, 41)
  staleWork.usageLimits.checkedAt = new Date(now - 25 * 60000).toISOString()
  const stalePersonal = row('codex_personal', 100, 40)
  stalePersonal.usageLimits.checkedAt = new Date(now - 25 * 60000).toISOString()
  const freshRows = [row('codex', 96, 41), row('codex_personal', 100, 40), antigravityRow(80, 40)]

  let fetches = 0
  let refreshes = 0
  const recovered = await routeWithRefresh(
    'antigravity',
    'auto',
    { role: 'council_correctness' },
    MULTI_ACCOUNT_CONFIG,
    {
      now: () => now,
      fetchProviders: async () => (++fetches === 1 ? [staleWork, stalePersonal, antigravityRow(80, 40)] : freshRows),
      refreshProviders: async () => { refreshes++; return true },
    },
  )
  assert.equal(fetches, 2)
  assert.equal(refreshes, 1)
  assert.equal(recovered.refreshed, true)
  assert.equal(recovered.needsRefresh, undefined)
  assert.equal(recovered.resolved.providerInstanceId, 'codex')
  assert.equal(recovered.resolved.model, 'gpt-6.3-astra')

  // Never loops past 1 refresh if snapshot stays stale
  let stuckRefreshes = 0
  const stillStale = await routeWithRefresh(
    'antigravity',
    'auto',
    { role: 'council_correctness' },
    MULTI_ACCOUNT_CONFIG,
    {
      now: () => now,
      fetchProviders: async () => [staleWork, stalePersonal, antigravityRow(80, 40)],
      refreshProviders: async () => { stuckRefreshes++; return true },
    },
  )
  assert.equal(stuckRefreshes, 1)
  assert.equal(stillStale.refreshed, true)
  assert.equal(stillStale.needsRefresh, true)
  assert.equal(stillStale.resolved.providerInstanceId, null)
  assert.match(stillStale.refreshAction, /after automatic refresh/)

  // Fresh snapshots skip refresh entirely
  let skippedRefreshes = 0
  const alreadyFresh = await routeWithRefresh(
    'antigravity',
    'auto',
    { role: 'council_correctness' },
    MULTI_ACCOUNT_CONFIG,
    {
      now: () => now,
      fetchProviders: async () => freshRows,
      refreshProviders: async () => { skippedRefreshes++; return true },
    },
  )
  assert.equal(skippedRefreshes, 0)
  assert.equal(alreadyFresh.refreshed, undefined)
  assert.equal(alreadyFresh.resolved.providerInstanceId, 'codex')

  // Non-ACP environments (refresh returns false) stay graceful and instruct MCP refresh
  const noAuto = await routeWithRefresh(
    'antigravity',
    'auto',
    { role: 'council_correctness' },
    MULTI_ACCOUNT_CONFIG,
    {
      now: () => now,
      fetchProviders: async () => [staleWork, stalePersonal, antigravityRow(80, 40)],
      refreshProviders: async () => false,
    },
  )
  assert.equal(noAuto.refreshed, undefined)
  assert.equal(noAuto.needsRefresh, true)
  assert.match(noAuto.refreshAction, /orchestrator_capabilities\(\{ refresh: true \}\)/)
})

test('step_reviewer and challenger reach gemini as the third family', () => {
  const reviewer = route(
    [row('codex'), row('codex_personal'), row('claudeAgent', 10, 10), antigravityRow()],
    'antigravity', 'auto', now, { role: 'step_reviewer', excludeFamilies: ['codex'] }, MULTI_ACCOUNT_CONFIG,
  ).resolved
  assert.equal(reviewer.providerInstanceId, 'antigravity')
  assert.equal(reviewer.model, 'gemini-4-neon')
  assert.deepEqual(reviewer.options, { thought_level: 'high' })

  const challenger = route(
    [row('codex'), row('claudeAgent'), antigravityRow()],
    'claudeAgent', 'auto', now, { role: 'challenger', excludeFamilies: ['claude', 'codex'] }, MULTI_ACCOUNT_CONFIG,
  ).resolved
  assert.equal(challenger.providerInstanceId, 'antigravity')
  assert.equal(challenger.model, 'gemini-4-neon')
})

test('critical implementation and scoped orchestration fall back while council seats never do', () => {
  const rows = [row('codex'), row('claudeAgent', 10, 10), row('claudeAgent_claude_work', 10, 10), antigravityRow()]
  const res = route(rows, 'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(resolveRole(res, 'implementer_critical', {}, MULTI_ACCOUNT_CONFIG).model, 'gpt-6.3-astra')
  assert.equal(resolveRole(res, 'orchestrator', {}, MULTI_ACCOUNT_CONFIG).providerInstanceId, 'antigravity')
  assert.equal(resolveRole(res, 'council_quality', {}, MULTI_ACCOUNT_CONFIG).providerInstanceId, null)

  const scoped = route([row('codex', 10, 10), row('claudeAgent_claude_work'), antigravityRow()], 'claudeAgent_claude_work', 'work-only', now, {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(resolveRole(scoped, 'orchestrator', {}, MULTI_ACCOUNT_CONFIG).providerInstanceId, 'claudeAgent_claude_work')
  assert.equal(resolveRole(scoped, 'council_lead', {}, MULTI_ACCOUNT_CONFIG).providerInstanceId, null)
})

test('needsRefresh fires for a role only when a refresh could improve its route', () => {
  const stale = p => {
    p.usageLimits.checkedAt = new Date(now - 25 * 60000).toISOString()
    return p
  }
  const run = (rows, role, excludeFamilies) => route(rows, 'antigravity', 'auto', now, { role, excludeFamilies }, MULTI_ACCOUNT_CONFIG)

  // Fresh primary: neither a stale fallback family nor a stale sibling account matters.
  const fresh = run(
    [row('codex'), stale(row('codex_personal')), stale(row('claudeAgent')), antigravityRow()], 'step_reviewer')
  assert.equal(fresh.resolved.providerInstanceId, 'codex')
  assert.equal(fresh.needsRefresh, undefined)
  assert.deepEqual(Object.keys(fresh.refreshReasons).sort(), ['claude', 'codex'])
  assert.equal(run([row('codex', 45, 45), stale(row('codex_personal'))], 'step_reviewer').needsRefresh, undefined)

  // Stale primary: fires on fallback, and names only the skipped higher-priority family.
  const fellBack = run([stale(row('codex')), row('claudeAgent'), stale(antigravityRow())], 'step_reviewer')
  assert.equal(fellBack.resolved.providerInstanceId, 'claudeAgent')
  assert.equal(fellBack.needsRefresh, true)
  assert.deepEqual(fellBack.refreshableFamilies, ['codex'])

  // A stale but excluded primary cannot be improved by a refresh.
  assert.equal(run([stale(row('codex')), row('claudeAgent')], 'step_reviewer', ['codex']).needsRefresh, undefined)

  // No route: any stale non-excluded candidate fires.
  const none = run([stale(row('codex')), stale(antigravityRow())], 'step_reviewer', ['codex'])
  assert.equal(none.resolved.providerInstanceId, null)
  assert.deepEqual(none.refreshableFamilies, ['gemini'])

  // Conserve: fires only for a stale sibling of the chosen family.
  const conserve = run([row('codex', 25, 25), stale(row('codex_personal'))], 'step_reviewer')
  assert.equal(conserve.resolved.providerInstanceId, 'codex')
  assert.deepEqual(conserve.refreshableFamilies, ['codex'])
  assert.equal(
    run([row('codex', 25, 25), row('codex_personal', 10, 10), stale(row('claudeAgent'))], 'step_reviewer').needsRefresh,
    undefined,
  )

  // Bare calls still report any stale family.
  const bare = route([row('codex'), stale(row('codex_personal')), row('claudeAgent'), antigravityRow()], 'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(bare.needsRefresh, true)
  assert.deepEqual(bare.refreshableFamilies, ['codex'])
})

test('validateConfig rejects bad routing, orchestration and independence coverage', () => {
  const rejects = (change, pattern, base = MULTI_ACCOUNT_CONFIG) => {
    const cfg = structuredClone(base)
    change(cfg)
    assert.throws(() => validateConfig(cfg), pattern)
  }
  for (const key of ['default', 'deep']) {
    rejects(c => { c.orchestration[key].model = 'ghost' }, /orchestration\..*unknown model alias "ghost"/)
  }
  rejects(c => { c.orchestration.overrides.codex.model = 'ghost' }, /orchestration\.overrides\.codex/)
  rejects(c => { c.routing.conserveMaxInclusive = 15 }, /Invalid routing thresholds/)
  rejects(c => { c.routing.efficientMaxInclusive = 100 }, /Invalid routing thresholds/)
  rejects(c => { delete c.routing.reserveMaxInclusive }, /Invalid routing thresholds/)
  rejects(c => { c.routing.maxSnapshotAgeMinutes = 0 }, /maxSnapshotAgeMinutes/)
  rejects(c => { c.routing.accountSwitchDelta = -1 }, /accountSwitchDelta/)
  rejects(c => { c.steps.step_reviewer.alternatives.pop() }, /"step_reviewer" requires independence but spans only 2/)
  rejects(c => { c.steps.step_reviewer.alternatives = [{ model: 'correctness_reviewer', effort: 'high' }] }, /"step_reviewer" requires independence but spans only 1 provider families \(need 2\)/, PRESET_TWO)
  rejects(c => { c.profiles.tiers.standard.shipPlan.validator = 'missing_validator' }, /unknown step "missing_validator"/)
})

test('default 2-provider config and all presets validate and route cleanly', () => {
  assert.equal(validateConfig(FLOW_CONFIG), true)
  assert.equal(validateConfig(PRESET_TWO), true)
  assert.equal(validateConfig(PRESET_THREE), true)

  const twoRes = route([row('codex'), row('claudeAgent')], 'claudeAgent', 'auto', now, {}, PRESET_TWO)
  assert.deepEqual(twoRes.targets, { claude: 'claudeAgent', codex: 'codex' })
  assert.equal(resolveRole(twoRes, 'implementer_scoped', {}, PRESET_TWO).model, 'claude-sonnet-5-6')
  assert.equal(resolveRole(twoRes, 'validator', {}, PRESET_TWO).model, 'claude-sonnet-5-6')
  assert.equal(resolveRole(twoRes, 'step_reviewer', { excludeFamilies: ['claude'] }, PRESET_TWO).model, 'gpt-6.3-astra')
  assert.equal(resolveRole(twoRes, 'step_reviewer', { excludeFamilies: ['codex'] }, PRESET_TWO).model, 'claude-sonnet-5-6')
  assert.equal(resolveRole(twoRes, 'council_lead', {}, PRESET_TWO).model, 'claude-opus-5-6')
  assert.equal(resolveRole(twoRes, 'council_correctness', {}, PRESET_TWO).model, 'gpt-6.3-astra')
})

test('validator uses dedicated Sonnet 5.6 primary and falls back across families on quota limits', () => {
  const rows = [row('codex'), row('claudeAgent'), antigravityRow()]
  const res = route(rows, 'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG)

  const primary = resolveRole(res, 'validator', {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(primary.providerInstanceId, 'claudeAgent')
  assert.equal(primary.model, 'claude-sonnet-5-6')
  assert.equal(primary.taskRole, 'test')
  assert.deepEqual(primary.options, { effort: 'medium' })

  const noClaude = route(
    [row('codex'), row('claudeAgent', 10, 10), row('claudeAgent_claude_work', 10, 10), antigravityRow()],
    'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG,
  )
  const fallbackGemini = resolveRole(noClaude, 'validator', {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(fallbackGemini.providerInstanceId, 'antigravity')
  assert.equal(fallbackGemini.model, 'gemini-4-hydrogen')
  assert.deepEqual(fallbackGemini.options, { thought_level: 'high' })

  const codexOnly = route(
    [row('codex'), row('claudeAgent', 10, 10), row('claudeAgent_claude_work', 10, 10), antigravityRow(10, 10)],
    'antigravity', 'auto', now, {}, MULTI_ACCOUNT_CONFIG,
  )
  const fallbackCodex = resolveRole(codexOnly, 'validator', {}, MULTI_ACCOUNT_CONFIG)
  assert.equal(fallbackCodex.providerInstanceId, 'codex')
  assert.equal(fallbackCodex.model, 'gpt-6.2-sol')
  assert.deepEqual(fallbackCodex.options, { reasoningEffort: 'high' })
})

test('omitting mode honors routing.defaultMode and excludeSharedFromScopedModes=false', () => {
  const cfg = structuredClone(MULTI_ACCOUNT_CONFIG)
  cfg.routing.defaultMode = 'personal-only'
  cfg.routing.excludeSharedFromScopedModes = false
  const rows = [
    row('codex', 95, 95),
    row('codex_personal', 70, 70),
    row('claudeAgent_claude_work', 95, 95),
    row('claudeAgent', 70, 70),
    antigravityRow(85, 85),
  ]
  const res = route(rows, 'codex', undefined, now, { role: 'implementer_scoped' }, cfg)
  assert.equal(res.mode, 'personal-only')
  assert.deepEqual(res.targets, {
    gemini: 'antigravity',
    claude: 'claudeAgent',
    codex: 'codex_personal',
  })
  assert.equal(res.resolved.providerInstanceId, 'claudeAgent')
})

test('claude max seven_day_fable sub-window does not make seven_day weekly ambiguous', () => {
  const maxClaude = {
    instanceId: 'claudeAgent',
    enabled: true,
    installed: true,
    status: 'ready',
    auth: { status: 'authenticated' },
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        { id: 'five_hour', kind: 'session', label: 'Session', usedPercent: 0 },
        { id: 'seven_day', kind: 'weekly', label: 'Weekly', usedPercent: 10, resetsAt: new Date(now + 60000).toISOString() },
        { id: 'seven_day_fable', kind: 'weekly', label: 'Fable', usedPercent: 40, resetsAt: new Date(now + 60000).toISOString() },
      ],
    },
  }
  const res = route([maxClaude, row('codex_personal', 90, 90), antigravityRow()], 'codex_personal', 'personal-only', now, { role: 'implementer_scoped' }, MULTI_ACCOUNT_CONFIG)
  assert.equal(res.targets.claude, 'claudeAgent')
  assert.equal(res.accounts.claudeAgent.weekly, 90)
  assert.equal(res.resolved.providerInstanceId, 'claudeAgent')
})

test('--single-provider pins non-council steps to parent family while keeping council multi-provider', () => {
  const rows = [row('codex'), row('claudeAgent'), antigravityRow()]

  for (const role of [
    'orchestrator', 'explorer', 'code_locator', 'mechanical', 'deep_investigator',
    'challenger', 'architect', 'implementer_mechanical', 'implementer_routine',
    'implementer_scoped', 'implementer_complex', 'implementer_critical',
    'step_reviewer', 'verifier', 'validator',
  ]) {
    const res = route(rows, 'claudeAgent', 'auto', now, { role, singleProvider: true }, PRESET_THREE)
    assert.equal(res.singleProvider, true)
    assert.equal(res.pinnedFamily, 'claude')
    assert.equal(res.onlyFamily, 'claude')
    assert.equal(res.resolved.family, 'claude', `expected claude for ${role}`)
    assert.equal(res.resolved.providerInstanceId, 'claudeAgent', `expected claudeAgent for ${role}`)
  }

  // Council seats stay multi-provider even if --single-provider is passed
  const lead = route(rows, 'claudeAgent', 'auto', now, { role: 'council_lead', singleProvider: true }, PRESET_THREE)
  assert.equal(lead.singleProvider, true)
  assert.equal(lead.onlyFamily, undefined)
  assert.equal(lead.resolved.family, 'gemini')
  assert.equal(lead.resolved.councilMultiProvider, true)

  const quality = route(rows, 'claudeAgent', 'auto', now, { role: 'council_quality', singleProvider: true }, PRESET_THREE)
  assert.equal(quality.resolved.family, 'claude')
  assert.equal(quality.resolved.councilMultiProvider, true)

  const correctness = route(rows, 'claudeAgent', 'auto', now, { role: 'council_correctness', singleProvider: true }, PRESET_THREE)
  assert.equal(correctness.resolved.family, 'codex')
  assert.equal(correctness.resolved.councilMultiProvider, true)
})

test('--single-provider fails closed on pinned family reserve and ignores stale other providers until council', () => {
  const staleCodex = {
    instanceId: 'codex',
    enabled: true,
    installed: true,
    status: 'ready',
    auth: { status: 'authenticated' },
    usageLimits: { checkedAt: new Date(now - 30 * 60000).toISOString(), windows: [] },
  }
  const staleGemini = {
    instanceId: 'antigravity',
    enabled: true,
    installed: true,
    status: 'ready',
    auth: { status: 'authenticated' },
    usageLimits: { checkedAt: new Date(now - 30 * 60000).toISOString(), windows: [] },
  }

  // Stale Codex/Gemini do not trigger needsRefresh during solo non-council steps
  const soloReview = route([staleCodex, row('claudeAgent', 80, 80), staleGemini], 'claudeAgent', 'auto', now, {
    role: 'step_reviewer',
    singleProvider: true,
  }, PRESET_THREE)
  assert.equal(soloReview.resolved.family, 'claude')
  assert.equal(soloReview.needsRefresh, undefined)

  // Stale Codex DOES trigger needsRefresh when council needs Codex
  const councilCodex = route([staleCodex, row('claudeAgent', 80, 80), staleGemini], 'claudeAgent', 'auto', now, {
    role: 'council_correctness',
    singleProvider: true,
  }, PRESET_THREE)
  assert.equal(councilCodex.resolved.providerInstanceId, null)
  assert.equal(councilCodex.needsRefresh, true)
  assert.deepEqual(councilCodex.refreshableFamilies, ['codex'])

  // Pinned family in reserve fails closed — never spills to Codex or Gemini
  const claudeReserve = route([row('codex', 95, 95), row('claudeAgent', 10, 10), antigravityRow(95, 95)], 'claudeAgent', 'auto', now, {
    role: 'implementer_complex',
    singleProvider: true,
  }, PRESET_THREE)
  assert.equal(claudeReserve.resolved.providerInstanceId, null)
  assert.match(claudeReserve.resolved.unavailableReason, /claude\/.*family-unavailable/)
})

test('--single-provider and --only-family reject invalid or conflicting flags', () => {
  const rows = [row('codex'), row('claudeAgent'), antigravityRow()]
  assert.throws(
    () => route(rows, 'claudeAgent', 'auto', now, { role: 'step_reviewer', singleProvider: true, excludeFamilies: ['claude'] }, PRESET_THREE),
    /omit --exclude-family in single-provider mode/,
  )
  assert.throws(
    () => route(rows, 'claudeAgent', 'auto', now, { role: 'step_reviewer', onlyFamily: 'bogus' }, PRESET_THREE),
    /Unknown provider family for --only-family: bogus/,
  )
  assert.throws(
    () => route(rows, 'claudeAgent', 'auto', now, { role: 'step_reviewer', singleProvider: true, onlyFamily: 'codex' }, PRESET_THREE),
    /Cannot combine --single-provider/,
  )
  // Explicit --only-family strictly filters even council steps
  const strictCouncil = route(rows, 'claudeAgent', 'auto', now, { role: 'council_correctness', onlyFamily: 'claude' }, PRESET_THREE)
  assert.equal(strictCouncil.resolved.providerInstanceId, null)
  assert.equal(strictCouncil.resolved.unavailableReason, 'no-candidate-for-family-claude')
})

test('all shipped configs cover every non-council step for every configured provider family', () => {
  for (const cfg of [FLOW_CONFIG, PRESET_TWO, PRESET_THREE]) {
    const rows = Object.entries(cfg.providers).flatMap(([family, def]) =>
      def.instances.map(inst => (family === 'gemini' ? antigravityRow() : row(inst.id))),
    )
    for (const [family, def] of Object.entries(cfg.providers)) {
      const parentId = def.instances[0].id
      for (const [stepName, stepDef] of Object.entries(cfg.steps)) {
        if (stepDef.phase === 'council' || stepDef.strictNoFallback) continue
        const res = route(rows, parentId, 'auto', now, { role: stepName, singleProvider: true }, cfg)
        assert.equal(res.resolved.family, family, `config missing ${family} route for ${stepName}`)
        assert.ok(res.resolved.providerInstanceId, `config failed to resolve ${family} for ${stepName}`)
      }
      const summary = summarizeConfig(cfg, { onlyFamily: family })
      assert.match(summary, new RegExp(`single-provider: ${family}, council: multi-provider`))
      assert.match(summary, /\[multi-provider council\]/)
    }
  }
})
