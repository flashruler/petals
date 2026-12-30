import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./log-run.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'flow-runs-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

const cli = (file, args, input = '') =>
  spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input, env: { ...process.env, FLOW_RUN_LOG: file } })
const base = { project: 'demo', profile: 'standard', outcome: 'approved' }

test('append reads --json or stdin, creates the directory, and stamps only missing timestamps', () => {
  const file = join(dir, 'nested', 'runs.jsonl')
  assert.equal(cli(file, ['append', '--json', JSON.stringify({ ...base, notes: 'two\nlines' })]).status, 0)
  assert.equal(cli(file, ['append'], JSON.stringify({ ...base, timestamp: '2026-01-02T03:04:05.000Z' })).status, 0)
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n').map(l => JSON.parse(l))
  assert.equal(lines.length, 2)
  assert.ok(Number.isFinite(Date.parse(lines[0].timestamp)))
  assert.equal(lines[0].notes, 'two\nlines')
  assert.equal(lines[1].timestamp, '2026-01-02T03:04:05.000Z')
})

test('--file overrides FLOW_RUN_LOG', () => {
  const envFile = join(dir, 'env.jsonl')
  const flagFile = join(dir, 'flag.jsonl')
  assert.equal(cli(envFile, ['append', '--file', flagFile, '--json', JSON.stringify(base)]).status, 0)
  assert.equal(existsSync(envFile), false)
  assert.equal(existsSync(flagFile), true)
})

test('invalid runs and arguments fail without writing', () => {
  const file = join(dir, 'invalid.jsonl')
  for (const run of [
    [], { ...base, project: '' }, { ...base, outcome: undefined }, { ...base, reworkRounds: -1 },
    { ...base, blockers: 'none' }, { ...base, modelsUsed: [{ reworkRounds: 1 }] }, { ...base, timestamp: 'yesterday' },
  ]) assert.equal(cli(file, ['append', '--json', JSON.stringify(run)]).status, 1, JSON.stringify(run))
  for (const args of [['append', '--json', '{bad'], ['append', '--json'], [], ['--recent', '0'], ['--summary', '--recent']]) {
    assert.equal(cli(file, args).status, 1, args.join(' '))
  }
  assert.equal(existsSync(file), false)
})

test('--recent and --summary report runs, skip corrupt lines, and handle a missing log', () => {
  const file = join(dir, 'report.jsonl')
  assert.match(cli(file, ['--summary']).stdout, /No runs logged/)
  for (const [i, run] of [
    { reworkRounds: 0, councilDecision: 'APPROVED', modelsUsed: ['model-a', { model: 'model-b', reworkRounds: 2 }] },
    { reworkRounds: 3, councilDecision: 'APPROVED', modelsUsed: [{ model: 'model-b', reworkRounds: 1 }] },
    { profile: 'quick', outcome: 'blocked', blockers: ['quota'] },
  ].entries()) {
    assert.equal(cli(file, ['append', '--json', JSON.stringify({ ...base, project: `p${i}`, ...run })]).status, 0)
  }
  appendFileSync(file, '{"torn\n')

  const recent = cli(file, ['--recent', '2'])
  assert.match(recent.stderr, /Skipped 1 invalid line/)
  assert.deepEqual(recent.stdout.trimEnd().split('\n').map(l => l.split(' | ')[1]), ['p2', 'p1'])

  const { stdout } = cli(file, ['--summary'])
  assert.match(stdout, /Total runs: 3/)
  assert.match(stdout, /Profiles: standard=2, quick=1/)
  assert.match(stdout, /Outcomes: approved=2, blocked=1/)
  assert.match(stdout, /Council decisions: APPROVED=2, none=1/)
  assert.match(stdout, /Average rework rounds: 1\.50 \(2 runs reporting\)/)
  assert.match(stdout, /model-b: uses=2, rework=3/)
  assert.match(stdout, /model-a: uses=1, rework=0/)
})

test('singleProvider boolean is validated and surfaced in --recent', () => {
  const file = join(dir, 'solo.jsonl')
  assert.equal(cli(file, ['append', '--json', JSON.stringify({ ...base, singleProvider: 'yes' })]).status, 1)
  assert.equal(cli(file, ['append', '--json', JSON.stringify({ ...base, singleProvider: true })]).status, 0)
  assert.match(cli(file, ['--recent', '1']).stdout, /standard\[solo\]/)
})
