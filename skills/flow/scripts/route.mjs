import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_CONFIG_PATH = process.env.FLOW_CONFIG || join(__dirname, '..', 'flow.config.json')

const VALID_MODES = ['auto', 'personal-only', 'work-only']
const VALID_SCOPES = new Set(['work', 'personal', 'shared'])

export function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  const cfg = JSON.parse(readFileSync(configPath, 'utf8'))
  validateConfig(cfg)
  return cfg
}

export function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw Error('Config must be a JSON object')
  const r = cfg.routing
  if (!r || typeof r !== 'object') throw Error('Config missing routing')
  const bounds = [r.reserveMaxInclusive, r.conserveMaxInclusive, r.efficientMaxInclusive]
  if (!bounds.every(Number.isFinite)
      || !(0 <= bounds[0] && bounds[0] < bounds[1] && bounds[1] < bounds[2] && bounds[2] < 100)) {
    throw Error('Invalid routing thresholds: need 0 <= reserveMaxInclusive < conserveMaxInclusive < efficientMaxInclusive < 100')
  }
  if (r.defaultMode !== undefined && !VALID_MODES.includes(r.defaultMode)) {
    throw Error(`Invalid routing.defaultMode: "${r.defaultMode}" (expected ${VALID_MODES.join(', ')})`)
  }
  if (!(Number.isFinite(r.maxSnapshotAgeMinutes) && r.maxSnapshotAgeMinutes > 0)) {
    throw Error('Invalid routing.maxSnapshotAgeMinutes: must be > 0')
  }
  if (!(Number.isFinite(r.accountSwitchDelta) && r.accountSwitchDelta >= 0)) {
    throw Error('Invalid routing.accountSwitchDelta: must be >= 0')
  }
  if (!cfg.providers || typeof cfg.providers !== 'object' || Object.keys(cfg.providers).length === 0) {
    throw Error('Config missing providers')
  }
  const seenInstances = new Set()
  for (const [family, def] of Object.entries(cfg.providers)) {
    if (!Array.isArray(def.instances) || def.instances.length === 0) {
      throw Error(`Provider family "${family}" must define at least one instance`)
    }
    for (const inst of def.instances) {
      if (!inst?.id || !VALID_SCOPES.has(inst.scope)) {
        throw Error(`Invalid instance in provider "${family}": ${JSON.stringify(inst)}`)
      }
      if (seenInstances.has(inst.id)) throw Error(`Duplicate provider instance id: ${inst.id}`)
      seenInstances.add(inst.id)
    }
  }
  if (!cfg.models || typeof cfg.models !== 'object') throw Error('Config missing models')
  for (const [alias, m] of Object.entries(cfg.models)) {
    if (!m?.id || !cfg.providers[m.family]) {
      throw Error(`Model alias "${alias}" references unknown family "${m?.family}" or missing id`)
    }
  }
  if (cfg.orchestration) {
    const { default: standard, deep, overrides } = cfg.orchestration
    const refs = [['default', standard], ['deep', deep],
      ...Object.entries(overrides ?? {}).map(([k, ref]) => [`overrides.${k}`, ref])]
    for (const [key, ref] of refs) {
      if (!cfg.models[ref?.model]) {
        throw Error(`orchestration.${key} references unknown model alias "${ref?.model}"`)
      }
    }
  }
  if (!cfg.steps || typeof cfg.steps !== 'object') throw Error('Config missing steps')
  for (const [stepName, step] of Object.entries(cfg.steps)) {
    const refs = [step.primary, step.deep, ...(step.alternatives ?? [])].filter(Boolean)
    if (!step.primary) throw Error(`Step "${stepName}" missing primary assignment`)
    for (const ref of refs) {
      if (!cfg.models[ref.model]) {
        throw Error(`Step "${stepName}" references unknown model alias "${ref.model}"`)
      }
    }
    // Excluding the implementer's family must still leave an independent route (3 families when 3+ providers exist).
    const providerCount = Object.keys(cfg.providers).length
    if (step.requiresIndependence && providerCount >= 2) {
      const requiredFamilies = Math.min(3, providerCount)
      const families = new Set([step.primary, ...(step.alternatives ?? [])].map(ref => cfg.models[ref.model].family))
      if (families.size < requiredFamilies) {
        throw Error(`Step "${stepName}" requires independence but spans only ${families.size} provider families (need ${requiredFamilies})`)
      }
    }
  }
  if (cfg.profiles?.tiers) {
    for (const [tierName, tier] of Object.entries(cfg.profiles.tiers)) {
      const stepRefs = [
        ...(tier.study?.steps ?? []),
        tier.shipPlan?.defaultImplementer,
        tier.shipPlan?.stepReview,
        tier.shipPlan?.validator,
        ...(tier.council?.seats ?? []),
      ].filter(Boolean)
      for (const s of stepRefs) {
        if (!cfg.steps[s]) throw Error(`Profile "${tierName}" references unknown step "${s}"`)
      }
    }
  }
  return true
}

export const FLOW_CONFIG = loadConfig()

const home = homedir() + '/.t3'
const auth = (...args) => execFileSync(home + '/bin/t3', ['auth', 'session', ...args],
  { timeout: 6000, stdio: ['ignore', 'pipe', 'pipe'] })

// Local T3 desktop RPC, protocol 2. Never persist or log credentials or the config.
// The CLI prints error messages, so errors that could quote a token or ticket are replaced here.
async function providers() {
  const { port } = JSON.parse(readFileSync(home + '/userdata/server-runtime.json'))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('T3 server-runtime.json has no valid port')
  let token, sessionId
  try {
    ({ token, sessionId } = JSON.parse(auth('issue', '--scope', 'orchestration:read',
      '--ttl', '30s', '--label', 'Flow quota lookup', '--json')))
  } catch (err) {
    throw Error(`T3 auth session issue failed (${err.code ?? err.status ?? 'unreadable output'})`)
  }
  let ws, timer
  try {
    const host = '127.0.0.1:' + port
    const res = await fetch('http://' + host + '/api/auth/websocket-ticket/rpc', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(4000), redirect: 'error',
    }).catch(err => { throw Error(`T3 websocket ticket request failed (${err.cause?.code ?? err.name})`) })
    if (!res.ok) throw Error(`T3 websocket ticket request failed (HTTP ${res.status})`)
    const { ticket } = await res.json().catch(() => { throw Error('T3 websocket ticket response unreadable') })
    ws = new WebSocket('ws://' + host + '/ws?orchestrationProtocol=2&wsTicket=' + encodeURIComponent(ticket))
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('T3 RPC timed out')), 6000)
      ws.onerror = ws.onclose = () => reject(Error('T3 RPC connection closed'))
      ws.onopen = () => ws.send(JSON.stringify({
        _tag: 'Request', id: '1', tag: 'server.getConfig', payload: {}, headers: [],
      }) + '\n')
      ws.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(data)
          if (msg.requestId === '1' && msg._tag === 'Exit') {
            if (msg.exit?._tag === 'Success') resolve(msg.exit.value.providers)
            else reject(Error('server.getConfig failed'))
          }
        } catch { reject(Error('T3 RPC response unreadable')) }
      }
    })
  } finally {
    clearTimeout(timer)
    ws?.close()
    try { auth('revoke', sessionId) } catch {} // The 30s TTL covers a failed revoke; keep the primary error.
  }
}

export function canAutoRefresh(env = process.env) {
  return Boolean(env?.T3_ACP_MCP_NODE)
}

export function refreshProviders(env = process.env) {
  const nodeBin = env?.T3_ACP_MCP_NODE
  if (!nodeBin) return false
  const args = [
    ...(env.T3_ACP_MCP_ENTRYPOINT ? [env.T3_ACP_MCP_ENTRYPOINT] : []),
    'acp-mcp-call',
    'orchestrator_capabilities',
    '{"refresh":true}',
  ]
  try {
    execFileSync(nodeBin, args, {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 20000,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    return true
  } catch {
    return false
  }
}

export function capacityBand(remaining, cfg = FLOW_CONFIG) {
  if (!Number.isFinite(remaining)) return 'unavailable'
  const r = cfg.routing
  if (remaining <= r.reserveMaxInclusive) return 'reserve'
  if (remaining <= r.conserveMaxInclusive) return 'conserve'
  if (remaining <= r.efficientMaxInclusive) return 'efficient'
  return 'normal'
}

function selectPoolWindows(windows, kind, pool) {
  const base = windows.filter(w => w.kind === kind && !w.modelIds?.length)
  if (pool && pool !== 'default') {
    const prefix = pool + '-'
    const scoped = base.filter(w => typeof w.id === 'string' && w.id.startsWith(prefix))
    if (scoped.length > 0) return scoped
    const nonThirdParty = base.filter(w => !(typeof w.id === 'string' && w.id.startsWith('3p-')))
    return nonThirdParty.length === base.length ? base : []
  }
  if (base.length > 1) {
    const canonicalIds = kind === 'weekly' ? new Set(['seven_day', 'weekly']) : new Set(['five_hour', 'session'])
    const canonical = base.filter(w => canonicalIds.has(w.id))
    if (canonical.length === 1) return canonical
  }
  return base
}

function snapshot(p, now, pool = 'default', cfg = FLOW_CONFIG) {
  if (!p?.enabled || !p.installed || p.status !== 'ready' || p.auth?.status !== 'authenticated') {
    return { skip: 'unavailable', band: 'unavailable' }
  }
  const u = p.usageLimits
  if (u?.needsUsageAccess) {
    return { skip: 'unavailable', band: 'unavailable' }
  }
  if (!u || u.unavailable || !Array.isArray(u.windows)) {
    return { skip: 'missing snapshot', band: 'unavailable', refreshable: true }
  }
  const maxAgeMs = cfg.routing.maxSnapshotAgeMinutes * 60000
  const checkedAtMs = Date.parse(u.checkedAt)
  const age = now - checkedAtMs
  if (!(age >= -60000 && age <= maxAgeMs)) {
    return {
      skip: 'stale',
      band: 'unavailable',
      refreshable: true,
      ...(Number.isFinite(checkedAtMs)
        ? { checkedAt: u.checkedAt, ageMinutes: Math.round(age / 60000) }
        : {}),
    }
  }
  const values = { checkedAt: u.checkedAt }
  if (pool && pool !== 'default') values.pool = pool
  for (const kind of ['session', 'weekly']) {
    const windows = selectPoolWindows(u.windows, kind, pool)
    if (windows.length !== 1) return { skip: 'missing or ambiguous window', band: 'unavailable' }
    const { usedPercent, resetsAt } = windows[0]
    const unusedSession = kind === 'session' && usedPercent === 0 && resetsAt == null
    if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) {
      return { skip: 'invalid window', band: 'unavailable' }
    }
    if (!unusedSession) {
      const resetMs = Date.parse(resetsAt)
      if (!Number.isFinite(resetMs)) {
        return { skip: 'invalid window', band: 'unavailable' }
      }
      if (!(resetMs > now)) {
        return {
          skip: 'expired window',
          band: 'unavailable',
          refreshable: true,
          checkedAt: u.checkedAt,
          expiredReset: resetsAt,
        }
      }
    }
    values[kind] = 100 - usedPercent
    values[kind + 'Reset'] = resetsAt ?? null
  }
  values.remaining = Math.min(values.session, values.weekly)
  values.band = capacityBand(values.remaining, cfg)
  if (values.remaining <= cfg.routing.reserveMaxInclusive) values.skip = 'reserve'
  return values
}

function effortOptions(family, effort, cfg = FLOW_CONFIG) {
  const key = cfg.providers[family]?.effortOption
  if (!key || !effort) return {}
  return { [key]: effort }
}

function expandModelRef(ref, cfg) {
  const m = cfg.models[ref.model]
  if (!m) throw Error(`Unknown model alias: ${ref.model}`)
  return {
    alias: ref.model,
    family: m.family,
    model: m.id,
    label: m.label ?? m.id,
    effort: ref.effort,
  }
}

function findParentInfo(parent, cfg) {
  for (const [family, def] of Object.entries(cfg.providers)) {
    const match = def.instances.find(i => i.id === parent)
    if (match) return { family, scope: match.scope }
  }
  return null
}

function isCouncilStep(stepDef) {
  return stepDef?.phase === 'council'
}

function resolveOnlyFamily(parentInfo, stepDef, opts, cfg) {
  if (opts.onlyFamily != null) {
    if (!cfg.providers[opts.onlyFamily]) {
      throw Error(`Unknown provider family for --only-family: ${opts.onlyFamily}`)
    }
    if (opts.singleProvider && opts.onlyFamily !== parentInfo.family) {
      throw Error(`Cannot combine --single-provider (${parentInfo.family}) with --only-family ${opts.onlyFamily}`)
    }
    return opts.onlyFamily
  }
  if (opts.singleProvider) {
    return isCouncilStep(stepDef) ? null : parentInfo.family
  }
  return null
}

function stepCandidates(stepDef, opts, cfg) {
  const allowConstrained = opts.allowConstrained !== false
  const primaryRef = (opts.tier === 'deep' && stepDef.deep) ? stepDef.deep : stepDef.primary
  return [
    { ...expandModelRef(primaryRef, cfg), fallbackUsed: false },
    ...((allowConstrained && !stepDef.strictNoFallback)
      ? (stepDef.alternatives ?? []).map(c => ({ ...expandModelRef(c, cfg), fallbackUsed: true }))
      : []),
  ]
}

export function resolveRole(routeResult, stepName, opts = {}, cfg = FLOW_CONFIG) {
  const stepDef = cfg.steps[stepName]
  if (!stepDef) throw Error(`Unknown step/role: ${stepName}`)
  const excludeFamilies = new Set(opts.excludeFamilies ?? [])
  const onlyFamily = opts.onlyFamily ?? null
  if (onlyFamily && !cfg.providers[onlyFamily]) {
    throw Error(`Unknown provider family for --only-family: ${onlyFamily}`)
  }
  if (onlyFamily && excludeFamilies.has(onlyFamily)) {
    throw Error(`Cannot exclude "${onlyFamily}" when restricted to "${onlyFamily}" (omit --exclude-family in single-provider mode)`)
  }
  const allCandidates = stepCandidates(stepDef, opts, cfg)
  const candidates = onlyFamily ? allCandidates.filter(c => c.family === onlyFamily) : allCandidates

  const rejected = []
  const passes = stepDef.routine ? [['normal', 'efficient'], ['conserve']] : [['normal', 'efficient', 'conserve']]

  for (const allowedBands of passes) {
    for (const c of candidates) {
      if (excludeFamilies.has(c.family)) {
        rejected.push({ family: c.family, model: c.model, reason: 'excluded-for-independence' })
        continue
      }
      const instanceId = routeResult.targets[c.family]
      const band = routeResult.bands[c.family]
      if (!instanceId) {
        const refreshReasons = routeResult.refreshReasons?.[c.family]
        const reason = refreshReasons?.length
          ? `family-unavailable (${refreshReasons.join('/')})`
          : 'family-unavailable'
        rejected.push({ family: c.family, model: c.model, reason })
        continue
      }
      if (!allowedBands.includes(band)) {
        rejected.push({ family: c.family, model: c.model, reason: `band-${band}` })
        continue
      }
      return {
        role: stepName,
        phase: stepDef.phase,
        taskRole: stepDef.taskRole,
        providerInstanceId: instanceId,
        family: c.family,
        modelAlias: c.alias,
        model: c.model,
        label: c.label,
        effort: c.effort,
        options: effortOptions(c.family, c.effort, cfg),
        band,
        fallbackUsed: c.fallbackUsed,
      }
    }
  }

  return {
    role: stepName,
    phase: stepDef.phase,
    taskRole: stepDef.taskRole,
    providerInstanceId: null,
    family: null,
    modelAlias: null,
    model: null,
    label: null,
    effort: null,
    options: null,
    band: 'unavailable',
    fallbackUsed: false,
    unavailableReason: rejected.length
      ? rejected.map(r => `${r.family}/${r.model}:${r.reason}`).join(', ')
      : onlyFamily
        ? `no-candidate-for-family-${onlyFamily}`
        : 'no-eligible-candidate',
  }
}

export function route(rows, parent, mode, now = Date.now(), opts = {}, cfg = FLOW_CONFIG) {
  const effectiveMode = mode ?? cfg.routing?.defaultMode ?? 'auto'
  const parentInfo = findParentInfo(parent, cfg)
  if (!parentInfo) throw Error(`Unknown parent provider instance: ${parent}`)
  if (!VALID_MODES.includes(effectiveMode)) throw Error(`Unknown mode: ${effectiveMode} (expected ${VALID_MODES.join(', ')})`)

  const switchDelta = cfg.routing.accountSwitchDelta
  const excludeShared = cfg.routing.excludeSharedFromScopedModes !== false
  const requiredScope = effectiveMode === 'work-only' ? 'work' : effectiveMode === 'personal-only' ? 'personal' : null
  const allowSharedInScoped = Boolean(opts.allowSharedInAccountMode)

  const accounts = {}
  const targets = {}
  const bands = {}
  const refreshReasons = {}

  for (const [family, def] of Object.entries(cfg.providers)) {
    const pool = def.quotaPool ?? 'default'
    const eligible = []
    const familyReasons = new Set()

    for (const inst of def.instances) {
      const snap = snapshot(rows.find(p => p.instanceId === inst.id), now, pool, cfg)
      if (requiredScope) {
        if (inst.scope === 'shared' && excludeShared && !allowSharedInScoped) {
          accounts[inst.id] = snap.skip ? snap : { ...snap, skip: 'unclassified-for-account-mode' }
          continue
        }
        if (inst.scope !== requiredScope && inst.scope !== 'shared') {
          accounts[inst.id] = snap
          continue
        }
      }
      accounts[inst.id] = snap
      if (snap.refreshable) familyReasons.add(snap.skip)
      if (!snap.skip) eligible.push({ inst, snap })
    }

    if (familyReasons.size > 0) refreshReasons[family] = [...familyReasons]

    let choice = null
    if (eligible.length === 1) {
      choice = eligible[0].inst.id
    } else if (eligible.length > 1) {
      const preferred = (effectiveMode === 'auto' && (parentInfo.scope === 'work' || parentInfo.scope === 'personal'))
        ? eligible.find(e => e.inst.scope === parentInfo.scope)
        : null

      if (preferred) {
        let best = preferred
        for (const cand of eligible) {
          if (cand.inst.id === preferred.inst.id) continue
          const threshold = best.inst.id === preferred.inst.id
            ? preferred.snap.remaining + switchDelta
            : best.snap.remaining + 1
          if (cand.snap.remaining >= threshold) best = cand
        }
        choice = best.inst.id
      } else {
        // Neutral parent (shared) or multi-instance same-scope: pick highest remaining (first declared wins ties)
        let best = eligible[0]
        for (const cand of eligible.slice(1)) {
          if (cand.snap.remaining > best.snap.remaining) best = cand
        }
        choice = best.inst.id
      }
    }

    targets[family] = choice
    bands[family] = choice ? accounts[choice].band : 'unavailable'
  }

  const result = { mode: effectiveMode, parent, targets, bands, accounts }
  if (Object.keys(refreshReasons).length > 0) result.refreshReasons = refreshReasons

  const stepDef = opts.role ? cfg.steps[opts.role] : null
  if (opts.role && !stepDef) throw Error(`Unknown step/role: ${opts.role}`)
  const effectiveOnlyFamily = resolveOnlyFamily(parentInfo, stepDef, opts, cfg)
  if (opts.singleProvider) {
    result.singleProvider = true
    result.pinnedFamily = parentInfo.family
  }
  if (effectiveOnlyFamily) {
    result.onlyFamily = effectiveOnlyFamily
  }

  let relevantRefreshableFamilies = effectiveOnlyFamily
    ? (refreshReasons[effectiveOnlyFamily] ? [effectiveOnlyFamily] : [])
    : Object.keys(refreshReasons)
  if (opts.role) {
    result.resolved = resolveRole(result, opts.role, {
      excludeFamilies: opts.excludeFamilies,
      onlyFamily: effectiveOnlyFamily,
      allowConstrained: opts.allowConstrained,
      tier: opts.tier,
    }, cfg)
    if (opts.singleProvider && isCouncilStep(stepDef)) {
      result.resolved.councilMultiProvider = true
    }
    const excludeFamilies = new Set(opts.excludeFamilies ?? [])
    const candidateFamilies = [...new Set(stepCandidates(stepDef, opts, cfg).map(c => c.family))]
      .filter(f => !excludeFamilies.has(f) && (!effectiveOnlyFamily || f === effectiveOnlyFamily))
    // Refresh only when it could improve the route: no route, a higher-priority family was skipped,
    // or the chosen family is in conserve and has a stale sibling account.
    const { family: chosen, band } = result.resolved
    const improvable = chosen === null
      ? candidateFamilies
      : candidateFamilies.slice(0, candidateFamilies.indexOf(chosen) + (band === 'conserve' ? 1 : 0))
    relevantRefreshableFamilies = improvable.filter(f => refreshReasons[f])
  }

  if (relevantRefreshableFamilies.length > 0) {
    result.needsRefresh = true
    result.refreshableFamilies = relevantRefreshableFamilies
    result.refreshAction = 'Call orchestrator_capabilities({ refresh: true }) and re-run route.mjs once.'
  }

  return result
}

export async function routeWithRefresh(parent, mode, opts = {}, cfg = FLOW_CONFIG, deps = {}) {
  const effectiveMode = mode ?? cfg.routing?.defaultMode ?? 'auto'
  const fetchRows = deps.fetchProviders ?? providers
  const doRefresh = deps.refreshProviders ?? refreshProviders
  const nowFn = deps.now ?? (() => Date.now())

  let result = route(await fetchRows(), parent, effectiveMode, nowFn(), opts, cfg)
  if (result.needsRefresh && opts.autoRefresh !== false) {
    const refreshed = await doRefresh()
    if (refreshed) {
      result = route(await fetchRows(), parent, effectiveMode, nowFn(), opts, cfg)
      result.refreshed = true
      if (result.needsRefresh) {
        result.refreshAction = 'Snapshot remained stale/unavailable after automatic refresh; check Usage -> Limits in T3 Code.'
      }
    }
  }
  return result
}

export function summarizeConfig(cfg = FLOW_CONFIG, opts = {}) {
  const onlyFamily = opts.onlyFamily ?? null
  if (onlyFamily && !cfg.providers[onlyFamily]) {
    throw Error(`Unknown provider family for --only-family: ${onlyFamily}`)
  }
  const lines = []
  lines.push(`Flow config (schema v${cfg.$schema_version ?? '?'})${onlyFamily ? ` [single-provider: ${onlyFamily}, council: multi-provider]` : ''}`)
  lines.push('')
  lines.push('Step-to-Model Assignments:')
  for (const [name, step] of Object.entries(cfg.steps)) {
    if (onlyFamily && !isCouncilStep(step)) {
      const cands = stepCandidates(step, {}, cfg).filter(c => c.family === onlyFamily)
      if (cands.length === 0) {
        lines.push(`  [${step.phase}] ${name}: (no ${onlyFamily} model configured)`)
      } else {
        const [p, ...alts] = cands
        const altStr = alts.length ? ` | fallback: ${alts.map(e => `${e.model} (${e.effort})`).join(', ')}` : ''
        lines.push(`  [${step.phase}] ${name}: ${p.family}/${p.model} (${p.effort})${altStr}`)
      }
      continue
    }
    const p = expandModelRef(step.primary, cfg)
    const alts = (step.alternatives ?? []).map(a => {
      const e = expandModelRef(a, cfg)
      return `${e.model} (${e.effort})`
    })
    const altStr = alts.length ? ` | fallback: ${alts.join(', ')}` : ''
    const councilNote = (onlyFamily && isCouncilStep(step)) ? ' [multi-provider council]' : ''
    lines.push(`  [${step.phase}] ${name}: ${p.family}/${p.model} (${p.effort})${altStr}${councilNote}`)
  }
  lines.push('')
  lines.push('Providers:')
  for (const [family, def] of Object.entries(cfg.providers)) {
    const ids = def.instances.map(i => `${i.id}[${i.scope}]`).join(', ')
    lines.push(`  ${family} (${def.effortOption}, pool=${def.quotaPool ?? 'default'}): ${ids}`)
  }
  return lines.join('\n')
}

function parseCli(argv) {
  const positional = []
  const opts = { excludeFamilies: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--role') {
      opts.role = argv[++i]
    } else if (arg === '--tier') {
      opts.tier = argv[++i]
    } else if (arg === '--config') {
      opts.configPath = argv[++i]
    } else if (arg === '--exclude-family') {
      const v = argv[++i]
      if (v) opts.excludeFamilies.push(...v.split(',').filter(Boolean))
    } else if (arg === '--single-provider') {
      opts.singleProvider = true
    } else if (arg === '--only-family') {
      const v = argv[++i]
      if (!v) throw Error('--only-family requires a provider family name')
      opts.onlyFamily = v
    } else if (arg === '--no-fallback') {
      opts.allowConstrained = false
    } else if (arg === '--no-refresh') {
      opts.autoRefresh = false
    } else if (arg === '--allow-shared') {
      opts.allowSharedInAccountMode = true
    } else if (arg === '--summary') {
      opts.summary = true
    } else if (arg === '--validate') {
      opts.validate = true
    } else if (arg.startsWith('--')) {
      throw Error(`Unknown flag: ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  return { parent: positional[0], mode: positional[1], opts }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { parent, mode, opts } = parseCli(process.argv.slice(2))
    const cfg = opts.configPath ? loadConfig(opts.configPath) : FLOW_CONFIG
    if (opts.validate) {
      validateConfig(cfg)
      console.log(`Config valid (${opts.configPath ?? DEFAULT_CONFIG_PATH}): ${Object.keys(cfg.providers).length} providers, ${Object.keys(cfg.models).length} model aliases, ${Object.keys(cfg.steps).length} steps.`)
    } else if (opts.summary) {
      console.log(summarizeConfig(cfg, opts))
    } else {
      console.log(JSON.stringify(await routeWithRefresh(parent, mode, opts, cfg), null, 2))
    }
  } catch (err) {
    if (err?.message) console.error(`Error: ${err.message}`)
    console.error('No route. Check T3 desktop, Node 22+, flow.config.json, parent ID, mode and flags. No fallback authorized.')
    process.exitCode = 1
  }
}
