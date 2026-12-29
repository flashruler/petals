import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_LOG_PATH = process.env.FLOW_RUN_LOG || join(homedir(), '.t3', 'flow-runs.jsonl')

const REQUIRED = ['project', 'profile', 'outcome']
const TEXT = [...REQUIRED, 'routingMode', 'parent', 'councilDecision', 'notes']
const COUNTS = ['stepsCount', 'reworkRounds', 'councilRounds', 'refreshes']
const isCount = v => Number.isInteger(v) && v >= 0
const isText = v => typeof v === 'string' && v.trim() !== ''

// modelsUsed entries are "model-id" or { model, reworkRounds? }; only the object form attributes rework to a model.
const modelEntry = m => (typeof m === 'string' ? { model: m } : m)

export function validateRun(run) {
  if (!run || typeof run !== 'object' || Array.isArray(run)) throw Error('Run must be a JSON object')
  for (const key of REQUIRED) if (!isText(run[key])) throw Error(`Run needs a non-empty "${key}"`)
  for (const key of TEXT) if (run[key] != null && typeof run[key] !== 'string') throw Error(`"${key}" must be a string`)
  for (const key of COUNTS) if (run[key] != null && !isCount(run[key])) throw Error(`"${key}" must be a non-negative integer`)
  if (run.blockers != null && !(Array.isArray(run.blockers) && run.blockers.every(isText))) {
    throw Error('"blockers" must be an array of strings')
  }
  if (run.modelsUsed != null && !(Array.isArray(run.modelsUsed) && run.modelsUsed.map(modelEntry)
    .every(m => isText(m?.model) && (m.reworkRounds == null || isCount(m.reworkRounds))))) {
    throw Error('"modelsUsed" must be an array of model names or { model, reworkRounds } objects')
  }
  if (run.singleProvider != null && typeof run.singleProvider !== 'boolean') {
    throw Error('"singleProvider" must be a boolean')
  }
  if (run.timestamp != null && !(isText(run.timestamp) && Number.isFinite(Date.parse(run.timestamp)))) {
    throw Error('"timestamp" must be an ISO date string')
  }
}

export function appendRun(run, file = DEFAULT_LOG_PATH) {
  validateRun(run)
  const entry = { ...run, timestamp: run.timestamp ?? new Date().toISOString() }
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(entry) + '\n')
  return entry
}

export function readRuns(file = DEFAULT_LOG_PATH) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { runs: [], skipped: 0 }
    throw err
  }
  const runs = []
  let skipped = 0
  for (const line of text.split('\n').filter(l => l.trim())) {
    try {
      const run = JSON.parse(line)
      validateRun(run)
      runs.push(run)
    } catch { skipped++ }
  }
  return { runs, skipped }
}

export function formatRecent(runs, count = 10) {
  return runs.slice(-count).reverse().map(r => [
    r.timestamp, r.project, `${r.profile}${r.singleProvider ? '[solo]' : ''}`, r.outcome,
    `steps=${r.stepsCount ?? '?'}`, `rework=${r.reworkRounds ?? '?'}`,
    `council=${r.councilDecision ?? 'none'}${r.councilRounds ? ` (${r.councilRounds} rounds)` : ''}`,
    ...(r.blockers?.length ? [`blockers=${r.blockers.length}`] : []),
  ].join(' | ')).join('\n')
}

export function summarizeRuns(runs) {
  const tally = key => {
    const counts = new Map()
    for (const r of runs) counts.set(r[key] ?? 'none', (counts.get(r[key] ?? 'none') ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(', ')
  }
  const rework = runs.map(r => r.reworkRounds).filter(isCount)
  const models = new Map()
  for (const { model, reworkRounds = 0 } of runs.flatMap(r => r.modelsUsed ?? []).map(modelEntry)) {
    const m = models.get(model) ?? { uses: 0, rework: 0 }
    models.set(model, { uses: m.uses + 1, rework: m.rework + (reworkRounds ?? 0) })
  }
  return [
    `Total runs: ${runs.length}`,
    `Profiles: ${tally('profile')}`,
    `Outcomes: ${tally('outcome')}`,
    `Council decisions: ${tally('councilDecision')}`,
    `Average rework rounds: ${rework.length ? (rework.reduce((a, b) => a + b, 0) / rework.length).toFixed(2) : 'n/a'} (${rework.length} runs reporting)`,
    'Models:',
    ...[...models].sort((a, b) => b[1].uses - a[1].uses).map(([k, m]) => `  ${k}: uses=${m.uses}, rework=${m.rework}`),
  ].join('\n')
}

const USAGE = "Usage: log-run.mjs append [--json '<obj>'] | --recent [N] | --summary  [--file <path>]"

function parseCli(argv) {
  const opts = { file: DEFAULT_LOG_PATH, count: 10 }
  const setCommand = c => {
    if (opts.command) throw Error(USAGE)
    opts.command = c
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === 'append') setCommand('append')
    else if (arg === '--summary') setCommand('summary')
    else if (arg === '--recent') {
      setCommand('recent')
      if (/^[1-9]\d*$/.test(argv[i + 1] ?? '')) opts.count = Number(argv[++i])
    } else if (arg === '--json' || arg === '--file') {
      if (!argv[i + 1]) throw Error(`${arg} needs a value`)
      opts[arg.slice(2)] = argv[++i]
    } else throw Error(`Unknown argument: ${arg}\n${USAGE}`)
  }
  if (!opts.command) throw Error(USAGE)
  return opts
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { command, file, count, json } = parseCli(process.argv.slice(2))
    if (command === 'append') {
      if (json === undefined && process.stdin.isTTY) throw Error('append needs --json or JSON on stdin')
      const entry = appendRun(JSON.parse(json ?? readFileSync(0, 'utf8')), file)
      console.log(`Logged run ${entry.timestamp} to ${file}`)
    } else {
      const { runs, skipped } = readRuns(file)
      if (skipped) console.error(`Skipped ${skipped} invalid line(s) in ${file}`)
      if (!runs.length) console.log(`No runs logged in ${file}`)
      else console.log(command === 'recent' ? formatRecent(runs, count) : summarizeRuns(runs))
    }
  } catch (err) {
    console.error(`log-run: ${err.message}`)
    process.exitCode = 1
  }
}
