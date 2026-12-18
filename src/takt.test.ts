// Runs the real execFile path against small stand-in programs, never the installed takt.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, describe, test } from 'orca/testing'
import { demoAccounts, demoFleet } from './demo-data'
import { findPluginKey } from './open-panel'
import { parseAccounts, parseFleet } from './parse'
import { createTakt } from './takt'

let folder = ''

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orca-takt-'))
})
afterEach(() => rmSync(folder, { recursive: true }))

function program(body: string): string {
  const path = join(folder, 'takt')
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return path
}

function answer(json: unknown): string {
  writeFileSync(join(folder, 'answer.json'), JSON.stringify(json))
  return `cat '${folder}/answer.json'`
}

describe('takt', () => {
  test('reads each view with fixed arguments, sharing a pending read', async () => {
    const log = join(folder, 'log')
    const path = program(`echo "$*" >> '${log}'; sleep 0.1\n${answer(demoFleet)}`)
    const takt = createTakt({ programs: [join(folder, 'missing'), path] })
    const [first, second] = await Promise.all([takt.fleet(), takt.fleet(), takt.accounts()])
    assert.equal(first.problem, null)
    assert.equal(first.data?.running.length, 2)
    assert.equal(first, second)
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').sort(), [
      'panel --json accounts',
      'panel --json fleet'
    ])
  })

  test('answers with the last reading at once when asked to, without running takt', async () => {
    const log = join(folder, 'log')
    const takt = createTakt({ programs: [program(`echo run >> '${log}'\n${answer(demoFleet)}`)] })
    assert.deepEqual(await takt.fleet({ cached: true }), { data: null, fetchedAt: null, problem: null })
    const read = await takt.fleet()
    assert.equal(await takt.fleet({ cached: true }), read)
    assert.equal(readFileSync(log, 'utf8'), 'run\n')
  })

  test('waits for slow accounts without holding up the fleet', async () => {
    const path = program(`[ "$3" = accounts ] && sleep 6\n${answer(demoFleet)}`)
    const takt = createTakt({ programs: [path] })
    let accountsDone = false
    const accounts = takt.accounts().then(snapshot => {
      accountsDone = true
      return snapshot
    })
    assert.equal((await takt.fleet()).problem, null)
    assert.equal(accountsDone, false)
    assert.equal((await accounts).problem, null)
  })

  test('reports a missing program', async () => {
    const snapshot = await createTakt({ programs: [join(folder, 'missing')] }).fleet()
    assert.deepEqual(snapshot, { data: null, fetchedAt: null, problem: { kind: 'missing' } })
  })

  test('keeps the last good data when the coordinator is gone, then recovers', async () => {
    const takt = createTakt({ programs: [program(answer(demoFleet))] })
    const good = await takt.fleet()
    program('echo "takt: coordinator unavailable, check takt status" >&2; exit 1')
    assert.deepEqual(await takt.fleet(), {
      ...good,
      problem: { kind: 'unreachable', message: 'coordinator unavailable, check takt status' }
    })
    program(answer(demoFleet))
    assert.equal((await takt.fleet()).problem, null)
  })

  test('reports other errors with their first line', async () => {
    const takt = createTakt({ programs: [program('echo "takt: bad flag" >&2; echo more >&2; exit 2')] })
    assert.deepEqual((await takt.fleet()).problem, { kind: 'failed', message: 'bad flag' })
  })

  test('stops a program that hangs or prints too much', async () => {
    const hanging = createTakt({ programs: [program('exec sleep 5')], timeoutMs: 100 })
    assert.deepEqual((await hanging.fleet()).problem, { kind: 'timeout' })
    const noisy = createTakt({ programs: [program('exec yes')], maxBytes: 1_000 })
    assert.deepEqual((await noisy.fleet()).problem, { kind: 'too-large' })
  })

  test('reports answers it cannot read', async () => {
    for (const output of ['echo nonsense', 'echo "[]"', 'echo "{}"', 'true'])
      assert.deepEqual((await createTakt({ programs: [program(output)] }).fleet()).problem, {
        kind: 'invalid'
      })
  })
})

describe('parsing', () => {
  test('sorts demo rows into machines, jobs, queue and failures', () => {
    const fleet = parseFleet(demoFleet)
    assert.deepEqual(fleet?.machines.map(machine => [machine.title, machine.badge]), [
      ['atlas', 'ready'],
      ['mini', 'ready'],
      ['notebook', 'asleep']
    ])
    assert.deepEqual(fleet?.queued.map(job => job.waitShort), ['Waits for GPU memory'])
    assert.deepEqual(fleet?.failures.map(job => job.title), ['Package app'])
    assert.equal(parseAccounts(demoAccounts)?.accounts.length, 4)
  })

  test('keeps only failed and lost jobs, newest first', () => {
    const log = [
      { id: 'a', badge: 'failed', at: 1 },
      { id: 'b', badge: 'cancelled', at: 4, exit_code: 1 },
      { id: 'c', badge: 'lost', at: 3 },
      { id: 'd', badge: 'done', at: 5 }
    ]
    assert.deepEqual(parseFleet({ rows: [], log })?.failures.map(job => job.key), ['c#0', 'a#0'])
  })

  test('reads sizes, history and graphics memory', () => {
    const fleet = parseFleet(demoFleet)
    const [atlas] = fleet?.machines ?? []
    assert.equal(atlas?.os, 'Linux')
    assert.deepEqual(atlas?.reserved, { cores: 8, memory: 12_288 })
    assert.deepEqual(atlas?.gpus, [
      { name: 'RTX 4090', total: 24_576, used: 12_288, held: 1_024 },
      { name: 'RTX A2000', total: 12_288, used: 2_048, held: 0 }
    ])
    assert.deepEqual(fleet?.machines[1]?.kept, { cores: 2, memory: 4_096 })
    assert.equal(atlas?.stats[0]?.samples?.first.length, 20)
    assert.deepEqual(atlas?.stats[0]?.samples?.second.slice(0, 2), [3, 5])
    const { project, cores, memory } = fleet?.running[0] ?? {}
    assert.deepEqual([project, cores, memory], ['journal', 8, 12_288])
  })

  test("takes a job's size only from what it reserved, not from its measured use", () => {
    const rows = [{ kind: 'job', cpu: 3, memory: 700, measured_cpu: true }]
    const [job] = parseFleet({ rows })?.running ?? []
    assert.deepEqual([job?.cores, job?.memory], [undefined, undefined])
  })

  test('keeps the largest answer within what Orca lets a worker send', () => {
    // Three bytes each.
    const long = '語'.repeat(5_000)
    const many = <Item>(item: Item) => Array.from({ length: 200 }, () => item)
    const meter = { name: long, used: 1, hint: long, tooltip: long, markers: many({ name: long, used: 1 }) }
    const stat = { name: long, value: long, hint: long, samples: many([123_456_789, 123_456_789]) }
    const host = { os: long, vram: many({ name: long, total_mb: 123_456, used_mb: 12_345, held_mb: 1_234 }) }
    const texts = { title: long, subtitle: long, detail: long, hint: long, badge: long, warning: long, facts: many(long) }
    const row = { ...texts, host, provider: long, wait_short: long, id: long, machine: long, priority: long, who: long, meters: many(meter), stats: many(stat) }
    const rows = ['machine', 'job', 'queue'].flatMap(kind => many({ ...row, kind }))
    for (const answer of [parseFleet({ rows, log: many({ ...row, badge: 'failed' }) }), parseAccounts({ rows })]) {
      const json = JSON.stringify(answer)
      const bytes = new TextEncoder().encode(json).length
      assert.ok(bytes < 1_048_576, `${bytes} bytes`)
      assert.ok((json.match(/[[{]/g) ?? []).length < 10_000)
    }
  })

  test('survives missing fields, wrong types and repeated names', () => {
    const rows = [
      { kind: 'machine' },
      { kind: 'machine', title: 7, meters: [{ used: 400 }, { used: 'x' }, null], stats: 'no' },
      { kind: 'future', title: 'New' },
      null
    ]
    const fleet = parseFleet({ rows, log: 'no' })
    assert.deepEqual(fleet?.machines.map(machine => machine.key), ['#0', '#1'])
    assert.deepEqual(fleet?.machines[1]?.meters.map(meter => meter.used), [100, null])
    const odd = { kind: 'machine', cores: -1, host: 'no', stats: [{ name: 'CPU', value: '1%', samples: [null, [5, 'x'], 'no'] }] }
    const [machine] = parseFleet({ rows: [odd, { kind: 'job', job: 'no', cpu: 'x' }] })?.machines ?? []
    assert.equal(machine?.cores, undefined)
    assert.deepEqual(machine?.stats[0]?.samples, { first: [0, 5, 0], second: [0, 0, 0] })
    assert.deepEqual(parseAccounts({ rows: [{}] })?.accounts[0]?.meters, [])
  })
})

test('finds the running copy of this plugin', () => {
  const list = (local: string, installed: string) =>
    JSON.stringify({
      ok: true,
      result: {
        plugins: [
          { pluginKey: 'acme.other', status: 'running' },
          { pluginKey: 'local.takt-sidebar', status: local },
          { pluginKey: 'acme.takt-sidebar', status: installed }
        ]
      }
    })
  assert.equal(findPluginKey(list('disabled', 'running')), 'acme.takt-sidebar')
  assert.equal(findPluginKey(list('running', 'disabled')), 'local.takt-sidebar')
  assert.equal(findPluginKey(list('pending', 'disabled')), null)
  assert.equal(findPluginKey('{}'), null)
})

test('keeps the totals of lists it cuts', () => {
  const rows = ['machine', 'job', 'queue'].flatMap(kind => Array.from({ length: 130 }, () => ({ kind })))
  const fleet = parseFleet({ rows })
  assert.deepEqual(fleet?.totals, { machines: 130, running: 130, queued: 130 })
  assert.equal(fleet?.queued.length, 50)
  assert.equal(parseAccounts({ rows })?.total, 390)
})
