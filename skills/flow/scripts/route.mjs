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
  if (!cfg.steps || typeof cfg.steps !== 'object') throw Error('Config missing steps')
  for (const [stepName, step] of Object.entries(cfg.steps)) {
    const refs = [step.primary, step.deep, ...(step.alternatives ?? [])].filter(Boolean)
    if (!step.primary) throw Error(`Step "${stepName}" missing primary assignment`)
    for (const ref of refs) {
      if (!cfg.models[ref.model]) {
        throw Error(`Step "${stepName}" references unknown model alias "${ref.model}"`)
      }
    }
  }
  if (cfg.profiles?.tiers) {
    for (const [tierName, tier] of Object.entries(cfg.profiles.tiers)) {
      const stepRefs = [
        ...(tier.study?.steps ?? []),
        tier.shipPlan?.defaultImplementer,
        tier.shipPlan?.stepReview,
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
async function providers() {
  const { port } = JSON.parse(readFileSync(home + '/userdata/server-runtime.json'))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error()
  const { token, sessionId } = JSON.parse(auth('issue', '--scope', 'orchestration:read',
    '--ttl', '30s', '--label', 'Flow quota lookup', '--json'))
  let ws, timer
  try {
    const host = '127.0.0.1:' + port
    const res = await fetch('http://' + host + '/api/auth/websocket-ticket/rpc', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(4000), redirect: 'error',
    })
    if (!res.ok) throw Error()
    const { ticket } = await res.json()
    ws = new WebSocket('ws://' + host + '/ws?orchestrationProtocol=2&wsTicket=' + encodeURIComponent(ticket))
    return await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 6000)
      ws.onerror = ws.onclose = () => reject()
      ws.onopen = () => ws.send(JSON.stringify({
        _tag: 'Request', id: '1', tag: 'server.getConfig', payload: {}, headers: [],
      }) + '\n')
      ws.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(data)
          if (msg.requestId === '1' && msg._tag === 'Exit') resolve(msg.exit.value.providers)
        } catch { reject() }
      }
    })
  } finally {
    clearTimeout(timer)
    ws?.close()
    auth('revoke', sessionId)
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
  return base
}

function snapshot(p, now, pool = 'default', cfg = FLOW_CONFIG) {
  const u = p?.usageLimits
  if (!p?.enabled || !p.installed || p.status !== 'ready' || p.auth?.status !== 'authenticated'
      || u?.unavailable || u?.needsUsageAccess || !Array.isArray(u?.windows)) {
    return { skip: 'unavailable', band: 'unavailable' }
  }
  const maxAgeMs = cfg.routing.maxSnapshotAgeMinutes * 60000
  const age = now - Date.parse(u.checkedAt)
  if (!(age >= -60000 && age <= maxAgeMs)) return { skip: 'stale', band: 'unavailable' }
  const values = { checkedAt: u.checkedAt }
  if (pool && pool !== 'default') values.pool = pool
  for (const kind of ['session', 'weekly']) {
    const windows = selectPoolWindows(u.windows, kind, pool)
    if (windows.length !== 1) return { skip: 'missing or ambiguous window', band: 'unavailable' }
    const { usedPercent, resetsAt } = windows[0]
    const unusedSession = kind === 'session' && usedPercent === 0 && resetsAt == null
    if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100
        || (!unusedSession && !(Date.parse(resetsAt) > now))) {
      return { skip: 'invalid or expired window', band: 'unavailable' }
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

export function resolveRole(routeResult, stepName, opts = {}, cfg = FLOW_CONFIG) {
  const stepDef = cfg.steps[stepName]
  if (!stepDef) throw Error(`Unknown step/role: ${stepName}`)
  const excludeFamilies = new Set(opts.excludeFamilies ?? [])
  const allowConstrained = opts.allowConstrained !== false
  const primaryRef = (opts.tier === 'deep' && stepDef.deep) ? stepDef.deep : stepDef.primary

  const candidates = [
    { ...expandModelRef(primaryRef, cfg), fallbackUsed: false },
    ...((allowConstrained && !stepDef.strictNoFallback)
      ? (stepDef.alternatives ?? []).map(c => ({ ...expandModelRef(c, cfg), fallbackUsed: true }))
      : []),
  ]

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
        rejected.push({ family: c.family, model: c.model, reason: 'family-unavailable' })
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
      : 'no-eligible-candidate',
  }
}

export function route(rows, parent, mode = 'auto', now = Date.now(), opts = {}, cfg = FLOW_CONFIG) {
  const parentInfo = findParentInfo(parent, cfg)
  if (!parentInfo || !VALID_MODES.includes(mode)) throw Error()

  const switchDelta = cfg.routing.accountSwitchDelta
  const excludeShared = cfg.routing.excludeSharedFromScopedModes !== false
  const requiredScope = mode === 'work-only' ? 'work' : mode === 'personal-only' ? 'personal' : null
  const allowSharedInScoped = Boolean(opts.allowSharedInAccountMode)

  const accounts = {}
  const targets = {}
  const bands = {}

  for (const [family, def] of Object.entries(cfg.providers)) {
    const pool = def.quotaPool ?? 'default'
    const eligible = []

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
      if (!snap.skip) eligible.push({ inst, snap })
    }

    let choice = null
    if (eligible.length === 1) {
      choice = eligible[0].inst.id
    } else if (eligible.length > 1) {
      const preferred = (mode === 'auto' && (parentInfo.scope === 'work' || parentInfo.scope === 'personal'))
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

  const result = { mode, parent, targets, bands, accounts }
  if (opts.role) {
    result.resolved = resolveRole(result, opts.role, {
      excludeFamilies: opts.excludeFamilies,
      allowConstrained: opts.allowConstrained,
      tier: opts.tier,
    }, cfg)
  }
  return result
}

export function summarizeConfig(cfg = FLOW_CONFIG) {
  const lines = []
  lines.push(`Flow config (schema v${cfg.$schema_version ?? '?'})`)
  lines.push('')
  lines.push('Step-to-Model Assignments:')
  for (const [name, step] of Object.entries(cfg.steps)) {
    const p = expandModelRef(step.primary, cfg)
    const alts = (step.alternatives ?? []).map(a => {
      const e = expandModelRef(a, cfg)
      return `${e.model} (${e.effort})`
    })
    const altStr = alts.length ? ` | fallback: ${alts.join(', ')}` : ''
    lines.push(`  [${step.phase}] ${name}: ${p.family}/${p.model} (${p.effort})${altStr}`)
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
    } else if (arg === '--no-fallback') {
      opts.allowConstrained = false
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
  return { parent: positional[0], mode: positional[1] ?? 'auto', opts }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { parent, mode, opts } = parseCli(process.argv.slice(2))
    const cfg = opts.configPath ? loadConfig(opts.configPath) : FLOW_CONFIG
    if (opts.validate) {
      validateConfig(cfg)
      console.log(`Config valid (${opts.configPath ?? DEFAULT_CONFIG_PATH}): ${Object.keys(cfg.providers).length} providers, ${Object.keys(cfg.models).length} model aliases, ${Object.keys(cfg.steps).length} steps.`)
    } else if (opts.summary) {
      console.log(summarizeConfig(cfg))
    } else {
      console.log(JSON.stringify(route(await providers(), parent, mode, Date.now(), opts, cfg), null, 2))
    }
  } catch (err) {
    console.error('No route. Check T3 desktop, Node 22+, flow.config.json, parent ID, mode and flags. No fallback authorized.')
    process.exitCode = 1
  }
}
