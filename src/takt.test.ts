// Runs the real execFile path against small stand-in programs, never the installed takt.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, describe, test } from 'orca/testing'
import { demoAccounts, demoFleet } from './demo-data'
import { findPluginKey } from './open-panel'
import { logEnd } from './log-text'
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

describe('logs', () => {
  const log = { badge: 'failed', title: 'Build' }

  /** A takt that lists these failures and runs `body` for their logs. Each log it is asked for is noted. */
  async function taktWith(body: string, ids: unknown[] = ['build-17'], options = {}) {
    const fleet = answer({ rows: [], log: ids.map((id, index) => ({ ...log, id, title: `Build ${index}` })) })
    const asked = join(folder, 'asked')
    writeFileSync(asked, '')
    const takt = createTakt({
      programs: [program(`[ "$1" = panel ] && { ${fleet}; exit; }\necho "$*" >> '${asked}'\n${body}`)],
      ...options
    })
    await takt.fleet()
    return { takt, asked: () => readFileSync(asked, 'utf8') }
  }

  test('keeps the end of a log far larger than what it holds', async () => {
    const { takt, asked } = await taktWith("yes 'one of many lines' | head -n 300000; echo 'error: the reason'", undefined, {
      maxBytes: 1_000
    })
    const answered = await takt.log('build-17')
    assert.ok(!answered.problem)
    const lines = answered.text.split('\n')
    assert.equal(lines.length, 200)
    assert.equal(lines[0], 'one of many lines')
    assert.equal(lines.at(-1), 'error: the reason')
    assert.equal(answered.isCut, true)
    assert.equal(asked(), 'logs build-17\n')
  })

  test('passes on a short log whole, also a character that arrives in two pieces', async () => {
    const { takt } = await taktWith("printf 'caf\\303'; sleep 0.1; printf '\\251\\n'")
    assert.deepEqual(await takt.log('build-17'), { text: 'café', isCut: false })
  })

  test('answers for each finished job in its last reading, and for no other row', async () => {
    const { takt, asked } = await taktWith('echo text')
    const log = ['done', 'failed', 'lost', 'cancelled', 'running', 'queued', undefined].map(badge => ({
      id: `${badge}-1`,
      badge,
      kind: 'recent'
    }))
    const body = answer({ rows: [], log: [...log, { id: '7', badge: 'failed', kind: 'event' }] })
    program(`[ "$1" = panel ] && { ${body}; exit; }\necho "$*" >> '${folder}/asked'\necho text`)
    await takt.fleet()
    for (const id of ['running-1', 'queued-1', 'undefined-1', '7'])
      assert.deepEqual(await takt.log(id), { problem: { kind: 'gone' } }, id)
    for (const id of ['done-1', 'failed-1', 'lost-1', 'cancelled-1'])
      assert.deepEqual(await takt.log(id), { text: 'text', isCut: false }, id)
    assert.equal(asked(), 'logs done-1\nlogs failed-1\nlogs lost-1\nlogs cancelled-1\n')

    program(`${answer({ rows: [], log: [] })}`)
    await takt.fleet()
    assert.deepEqual(await takt.log('done-1'), { problem: { kind: 'gone' } })
  })

  test('asks only for a job in its last reading, and never with an option', async () => {
    const { takt, asked } = await taktWith('echo text', ['build-17', '--follow', '-f', 'a b', '../x', 7])
    for (const id of ['other-1', '--follow', '-f', 'a b', '../x', 7, '', undefined, null, ['build-17'], { id: 'build-17' }])
      assert.deepEqual(await takt.log(id), { problem: { kind: 'gone' } }, String(id))
    assert.equal(asked(), '')
    assert.equal((await takt.log('build-17')).problem, undefined)
  })

  test('tells a log that is gone from one that could not be read', async () => {
    const gone = await taktWith(`echo "takt: there's no job build-17." >&2; exit 3`)
    assert.deepEqual(await gone.takt.log('build-17'), { problem: { kind: 'gone' } })
    const away = await taktWith('echo half; echo "takt: coordinator unavailable" >&2; exit 1')
    assert.deepEqual(await away.takt.log('build-17'), {
      problem: { kind: 'unreachable', message: 'coordinator unavailable' }
    })
    const hanging = await taktWith('echo half; sleep 5', undefined, { timeoutMs: 300 })
    assert.deepEqual(await hanging.takt.log('build-17'), { problem: { kind: 'timeout' } })
    const endless = await taktWith('exec yes', undefined, { timeoutMs: 300 })
    assert.deepEqual(await endless.takt.log('build-17'), { problem: { kind: 'timeout' } })
  })

  test('does not call a log gone before the first reading of the jobs', async () => {
    const unread = createTakt({ programs: ['/nonexistent/takt'] })
    assert.equal((await unread.log('build-17')).problem?.kind, 'timeout')
    await unread.fleet()
    assert.equal((await unread.log('build-17')).problem?.kind, 'missing')
  })

  const end = (text: string, isCut = false) => logEnd(new TextEncoder().encode(text), isCut)

  test('shows plain text: no escapes, the last state of progress lines, no control characters', () => {
    const cases = [
      ['\x1b[1;31mred\x1b[0m \x1b[38:5:9mtext\x1b[K', 'red text'],
      ['\x1b]0;title\x07a \x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\', 'a link'],
      ['\x1b(Bplain\x1b=\x1b7', 'plain'],
      ['ends early\x1b[3', 'ends early'],
      ['ends in a title\n\x1b]0;title', 'ends in a title'],
      ['ends in a title\n\x1b]0;title\x1b', 'ends in a title'],
      ['the error\r\0\n\x07\n', 'the error'],
      ['\x1b[2K\x1b[1G10%\x1b[2K\x1b[1G50%\x1b[2K\x1b[Gfailed', 'failed'],
      ['10%\r50%\r100%\nnext\r\n', '100%\nnext'],
      ['50%\r\x1b[K100%\r', '100%'],
      ['working\r       \rdone', 'done'],
      ['\tkept\0\b\x7f\u0085', '\tkept'],
      ['<b>&amp;</b>', '<b>&amp;</b>']
    ] as const
    for (const [raw, expected] of cases)
      assert.deepEqual(end(raw), { text: expected, isCut: false }, JSON.stringify(raw))
  })

  test('starts a cut log with a whole line, not inside a character or an escape', () => {
    assert.deepEqual(end(';31mred\nwhole\n', true), { text: 'whole', isCut: true })
    assert.deepEqual(end('0%\r;31m50%\r\x1b[32m100%', true), { text: '100%', isCut: true })
    assert.deepEqual(logEnd(new Uint8Array([0xa9, 0x0a, 0x61]), true), { text: 'a', isCut: true })
    for (const newline of ['\n', '\r\n']) {
      const single = end(`;31m${'x'.repeat(5_000)}the end${newline}`, true).text
      assert.ok(single.startsWith('…x') && single.endsWith('the end'))
    }
  })

  test('tells an empty log', () => {
    for (const raw of ['', '\n\n', '\x1b[0m\r\n'])
      assert.deepEqual(end(raw), { text: '', isCut: false })
  })

  test('handles repeated marks without slowing down', () => {
    const started = Date.now()
    for (const part of ['\r', '\x1b]', '\x1b[', '\x1b[1G', '\x9d', '\x1b ', ' ', '\n'])
      for (const isCut of [false, true])
        end(`${part.repeat(Math.floor(500_000 / part.length))}x`, isCut)
    assert.ok(Date.now() - started < 2_000)
  })

  test('keeps the largest log within what Orca lets a worker send', () => {
    for (const part of ['語', '"', '\t', '\ud83d\ude00']) {
      const { text } = end(`x${part.repeat(3_000)}\n`.repeat(300))
      assert.equal(text.split('\n').length, 200)
      const bytes = new TextEncoder().encode(JSON.stringify(text)).length
      assert.ok(bytes < 1_000_000, `${bytes} bytes`)
      assert.ok(!/\\ud/.test(JSON.stringify(text)))
    }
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

  test('groups repeated failures', () => {
    const failure = { title: 'Tests', machine: 'atlas', job: { project: 'engine' }, badge: 'failed' }
    const repeats = Array.from({ length: 8 }, (_, index) => ({ ...failure, id: `t${index}`, at: 100 - index }))
    const others = ['a', 'b', 'c', 'd'].map((title, index) => ({ ...failure, title, id: title, at: 50 - index }))
    const { failures = [] } = parseFleet({ rows: [], log: [...others, ...repeats] }) ?? {}
    assert.deepEqual(failures.map(({ title }) => title), ['Tests', 'a', 'b', 'c', 'd'])
    assert.equal(failures[0]?.id, 't0')
    assert.deepEqual(failures[0]?.states, [{ name: 'failed', count: 8 }])
    assert.deepEqual(failures[0]?.earlier.map(({ at }) => at), [99, 98, 97, 96])
  })

  test('groups only the same title, project and machine, and counts failed and lost apart', () => {
    const failure = { title: 'Tests', machine: 'atlas', job: { project: 'engine' }, badge: 'failed' }
    const log = [
      { ...failure, id: 'a', at: 9, badge: 'lost' },
      { ...failure, id: 'b', at: 8 },
      { ...failure, id: 'c', at: 7, machine: 'mini' },
      { ...failure, id: 'd', at: 6, job: { project: 'web' } },
      { ...failure, id: 'e', at: 5, badge: undefined, exit_code: 1 },
      { id: 'f', badge: 'failed', at: 4 },
      { id: 'g', badge: 'failed', at: 3 }
    ]
    const { failures = [] } = parseFleet({ rows: [], log }) ?? {}
    assert.deepEqual(failures.map(({ id }) => id), ['a', 'c', 'd', 'f', 'g'])
    assert.deepEqual(failures[0]?.states, [{ name: 'lost', count: 1 }, { name: 'failed', count: 2 }])
    assert.equal(new Set(failures.map(({ group }) => group)).size, 5)
  })

  test('keeps all logged rows: unfinished jobs first, then the newest, with machine events told apart', () => {
    const log = [
      { id: 'a', badge: 'done', at: 5, kind: 'recent' },
      { id: 'b', badge: 'running', at: 1, kind: 'recent' },
      { id: 'c', badge: 'failed', at: 9, kind: 'recent' },
      { id: '3', badge: 'failed', at: 8, kind: 'event', title: 'atlas · image' },
      { id: 'd', at: 7, exit_code: 2 },
      { id: 'e', badge: 'new state', at: 2 }
    ]
    const { history = [], failures = [], totals } = parseFleet({ rows: [], log }) ?? {}
    assert.deepEqual(history.map(({ id, kind, badge }) => [id, kind, badge]), [
      ['e', 'unfinished', 'new state'],
      ['b', 'unfinished', 'running'],
      ['c', 'ended', 'failed'],
      ['3', 'event', 'failed'],
      ['d', 'ended', 'failed'],
      ['a', 'ended', 'done']
    ])
    assert.deepEqual(failures.map(({ id }) => id), ['c', 'd'])
    assert.equal(totals?.history, 6)
  })

  test("keeps each project's newest failures, and counts all", () => {
    const failed = (project: string, index: number) =>
      ({ id: `${project}-${index}`, title: `${project} ${index}`, badge: 'failed', at: 1_000 - index, job: { project } })
    const log = [
      ...Array.from({ length: 30 }, (_, index) => failed('engine', index)),
      ...Array.from({ length: 7 }, (_, index) => failed('web', 100 + index))
    ]
    const { failures = [], totals } = parseFleet({ rows: [], log }) ?? {}
    assert.deepEqual(failures.map(({ id }) => id), [
      ...[0, 1, 2, 3, 4].map(index => `engine-${index}`),
      ...[100, 101, 102, 103, 104].map(index => `web-${index}`)
    ])
    assert.deepEqual(totals?.failures, [{ project: 'engine', count: 30 }, { project: 'web', count: 7 }])
  })

  test('events of machines push no job out of the history, where only the newest show', () => {
    const jobs = Array.from({ length: 40 }, (_, index) => ({ id: `job-${index}`, kind: 'recent', badge: 'done', at: index }))
    const events = Array.from({ length: 50 }, (_, index) => ({ id: `${index}`, kind: 'event', badge: 'failed', at: 100 + index }))
    const { history = [], totals } = parseFleet({ rows: [], log: [...events, ...jobs] }) ?? {}
    const ofKind = (kind: string) => history.filter(entry => entry.kind === kind).map(({ id }) => id)
    assert.equal(ofKind('ended').length, 40)
    assert.deepEqual(ofKind('event'), [49, 48, 47, 46, 45, 44, 43, 42, 41, 40].map(String))
    assert.equal(totals?.history, 90)
  })

  test('tells who asked for a job, without its project', () => {
    const cases = [
      [{ who: 'Claude · web-shop', job: { project: 'web-shop', requested_by: 'Claude Code' } }, 'Claude Code'],
      [{ who: 'Claude · web-shop', job: { project: 'web-shop', requested_by: 'Claude Code (pane 2)' } }, 'Claude Code (pane 2)'],
      [{ who: 'Claude · web-shop', job: { project: 'web-shop' } }, 'Claude'],
      [{ who: 'web-shop', job: { project: 'web-shop' } }, undefined],
      [{ who: 'sam' }, 'sam'],
      [{ job: { requested_by: 7 } }, undefined]
    ] as const
    for (const [row, expected] of cases)
      for (const kind of ['job', 'queue', 'log']) {
        const { running = [], queued = [], history = [] } =
          parseFleet(kind === 'log' ? { rows: [], log: [row] } : { rows: [{ ...row, kind }] }) ?? {}
        assert.equal([...running, ...queued, ...history][0]?.requestedBy, expected, JSON.stringify(row))
      }
    const facts = ['web-shop · atlas', 'Claude Code · build-1', 'Claude Code · other']
    const [job] = parseFleet({ rows: [{ kind: 'job', id: 'build-1', facts, job: { requested_by: 'Claude Code' } }] })?.running ?? []
    assert.deepEqual(job?.facts, ['web-shop · atlas', 'build-1', 'Claude Code · other'])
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
    const row = { ...texts, host, provider: long, wait_short: long, id: long, machine: long, priority: long, who: long, job: { project: long, requested_by: long }, meters: many(meter), stats: many(stat) }
    const rows = ['machine', 'job', 'queue'].flatMap(kind => many({ ...row, kind }))
    const log = many({ ...row, badge: 'failed' }).map((failed, index) => ({
      ...failed,
      title: `${index}${long}`,
      job: { ...failed.job, project: `${index}${long}` }
    }))
    for (const answer of [parseFleet({ rows, log }), parseAccounts({ rows })]) {
      const json = JSON.stringify(answer)
      const bytes = new TextEncoder().encode(json).length
      assert.ok(bytes < 1_048_576, `${bytes} bytes`)
      assert.ok((json.match(/[[{]/g) ?? []).length < 10_000)
    }
  })

  test('keeps 60 recent jobs of a usual length, next to long lists', () => {
    const text = 'A title or a reason as long as Takt usually has'
    const row = { title: text, warning: text, wait_short: text, facts: [text, text, text, text, text], job: { project: text } }
    const rows = ['machine', 'job', 'queue'].flatMap(kind => Array.from({ length: 100 }, () => ({ ...row, kind })))
    const log = Array.from({ length: 80 }, (_, index) => ({ ...row, id: `job-${index}`, badge: 'done' }))
    const fleet = parseFleet({ rows, log })
    assert.deepEqual([fleet?.history.length, fleet?.totals.history], [60, 80])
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
  assert.deepEqual(fleet?.totals, { machines: 130, running: 130, queued: 130, history: 0, failures: [] })
  assert.equal(fleet?.queued.length, 50)
  assert.equal(parseAccounts({ rows })?.total, 390)
})
