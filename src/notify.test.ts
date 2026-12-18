import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { afterEach, assert, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { demoFleet } from './demo-data'
import { createNotifier, type Notifier } from './notify'
import { parseJobs } from './notify-jobs'
import { parseAccounts } from './parse'
import type { Problem } from './protocol'
import { createTakt } from './takt'
import { HOUR, MINUTE } from './time'

const SECOND = 1_000
const START = Date.UTC(2026, 11, 18, 12)

type Sent = { title: string; body: string }
type Settings = Record<string, boolean | number>
type Row = Record<string, unknown>

let mounted: TestWorker | undefined
afterEach(() => mounted?.deactivate())

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 2))

async function mount(settings: Settings, { answer = (): unknown => ({ delivered: true }), accountsMs = HOUR } = {}) {
  // `set` is by how much the clock was set forward, or back.
  const state = { now: START, set: 0, log: [] as Row[], rows: [] as Row[], fleetReads: 0, accountReads: 0, answer }
  const host = mockHost({ settings, results: { 'notifications.show': () => state.answer() } })
  let notifier: Notifier | undefined
  let api: OrcaWorkerApi | undefined
  const worker = await mountWorker(
    {
      default: (orca: OrcaWorkerApi) => {
        api = orca
        notifier = createNotifier(orca, {
          readFleet: () => (state.fleetReads += 1),
          readAccounts: () => (state.accountReads += 1),
          now: () => state.now + state.set,
          steady: () => state.now,
          accountsMs
        })
      },
      deactivate: () => notifier?.stop()
    },
    { host }
  )
  mounted = worker
  await settle()

  /** Time passes as it does while Takt is read every 15 seconds. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 15 * SECOND) {
      state.now += Math.min(left, 15 * SECOND)
      await read()
    }
  }
  const read = async (problem: Problem | null = null) => {
    const jobs = parseJobs({ rows: state.rows, log: state.log })
    await notifier?.fleet({ data: null, fetchedAt: state.now + state.set, problem }, jobs)
  }
  const readAccounts = async (meters: Row[], { account = {} as Row, problem = null as Problem | null } = {}) => {
    const data = parseAccounts({ rows: [{ title: 'Claude Code', subtitle: 'Work', provider: 'claude', meters, ...account }] })
    await notifier?.accounts({ data, fetchedAt: state.now, problem })
  }
  const set = async (key: string, value: boolean | number) => {
    await api?.settings.set(key, value)
    await settle()
  }
  const sent = () => host.callsOf('notifications.show') as Sent[]
  return { state, worker, pass, read, readAccounts, set, sent }
}

function failure(id: string, at: number, extra: Row = {}, job: Row = {}): Row {
  return { kind: 'recent', badge: 'failed', id, title: 'Unit tests', at, job: { project: 'journal', ended: at, ...job }, ...extra }
}

function queued(id: string, created: number, job: Row = {}): Row {
  return { kind: 'queue', badge: 'queued', id, title: 'Release build', job: { project: 'studio', created, ...job } }
}

test('takes all jobs from a fleet reading, with the times Takt gives', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orca-takt-'))
  try {
    const program = join(folder, 'takt')
    writeFileSync(program, `#!/bin/sh\ncat <<'END'\n${JSON.stringify(demoFleet)}\nEND\n`, { mode: 0o755 })
    const takt = createTakt({ programs: [program] })
    assert.equal(takt.jobs(), null)
    await takt.fleet()
    assert.deepEqual(takt.jobs(), {
      failed: [{ id: 'build-17', name: 'Package app', project: 'studio', isLost: false, endedAt: 1797601072844 }],
      queued: [{ id: 'test-20', name: 'Integration tests', project: 'engine', createdAt: 1797601612844, requeues: 0 }],
      notWaiting: [{ id: 'test-18', requeues: 0 }, { id: 'build-19', requeues: 0 }]
    })
  } finally {
    rmSync(folder, { recursive: true })
  }
})

// Failures

test('notifies of nothing while every setting is off', async () => {
  const { state, pass, read, readAccounts, sent } = await mount({})
  await read()
  state.log = [failure('a', START + SECOND)]
  state.rows = [queued('q', START)]
  await readAccounts([{ name: 'Weekly', used: 10 }])
  await readAccounts([{ name: 'Weekly', used: 95 }])
  await pass(HOUR)
  assert.deepEqual(sent(), [])
  assert.equal(state.accountReads, 0)
})

test('notifies once of a failure, never of those from before', async () => {
  const { state, pass, read, sent } = await mount({ notifyFailures: true })
  state.log = [failure('old', START - MINUTE)]
  await read()
  state.log = [failure('new', START + SECOND), ...state.log]
  await pass(5 * MINUTE)
  assert.deepEqual(sent(), [{ title: '1 job failed', body: 'Failed: Unit tests · journal' }])
})

test('misses no failure, however many share a title or end at once', async () => {
  const { state, pass, read, sent } = await mount({ notifyFailures: true })
  await read()
  state.log = Array.from({ length: 30 }, (_, index) => failure(`a${index}`, START + index))
  state.log.push(failure('lost', START, { badge: 'lost' }))
  await read()
  await pass(5 * MINUTE)
  assert.equal(sent().length, 1)
  assert.equal(sent()[0]?.title, '30 jobs failed · 1 job was lost')
  assert.equal(sent()[0]?.body.split('\n').at(-1), 'and 27 more')
})

test('gathers failures that follow a notification within a minute', async () => {
  const { state, pass, read, sent } = await mount({ notifyFailures: true })
  await read()
  for (let index = 0; index < 10; index += 1) {
    state.log = [failure(`a${index}`, state.now), ...state.log]
    await pass(5 * SECOND)
  }
  assert.deepEqual(sent().map(({ title }) => title), ['1 job failed'])
  await pass(MINUTE)
  assert.deepEqual(sent().map(({ title }) => title), ['1 job failed', '9 jobs failed'])
})

test('a failure that leaves the list and comes back is not new', async () => {
  const { state, pass, read, sent } = await mount({ notifyFailures: true })
  await read()
  const log = [failure('a', START + SECOND)]
  for (const next of [log, [], log, [], log]) {
    state.log = next
    await pass(2 * MINUTE)
  }
  // It ended long before the first reading, which missed it.
  state.log = [...log, failure('older', START - HOUR)]
  await pass(2 * MINUTE)
  assert.equal(sent().length, 1)
})

test('an unreadable reading neither counts as the first nor makes anything new', async () => {
  const { state, read, pass, sent } = await mount({ notifyFailures: true })
  const problem: Problem = { kind: 'unreachable' }
  await read(problem)
  state.log = [failure('old', START)]
  await pass(MINUTE)
  state.log = []
  await read(problem)
  state.log = [failure('old', START)]
  await pass(MINUTE)
  assert.deepEqual(sent(), [])
})

test("ignores events of machines and other jobs' ends, and counts a shared run once", async () => {
  const { state, read, pass, sent } = await mount({ notifyFailures: true })
  await read()
  state.log = [
    failure('7', START, { kind: 'event' }),
    failure('done', START, { badge: 'done' }),
    failure('cancelled', START, { badge: 'cancelled' }),
    failure('lead', START),
    failure('follower', START, {}, { shares: 'lead' })
  ]
  await pass(2 * MINUTE)
  assert.deepEqual(sent().map(({ title }) => title), ['1 job failed'])
})

test('a setting applies without a restart, and only to what comes after it', async () => {
  const { state, read, pass, set, sent } = await mount({})
  await read()
  state.log = [failure('before', START)]
  await pass(MINUTE)
  await set('notifyFailures', true)
  assert.equal(state.fleetReads, 1)
  await pass(MINUTE)
  assert.deepEqual(sent(), [])
  state.log = [failure('after', state.now), ...state.log]
  await pass(MINUTE)
  assert.equal(sent().length, 1)
  await set('notifyFailures', false)
  state.log = [failure('off', state.now), ...state.log]
  await pass(5 * MINUTE)
  assert.equal(sent().length, 1)
  await set('notifyFailures', true)
  await pass(5 * MINUTE)
  assert.equal(sent().length, 1)
})

test('drops what it gathered for a setting that is switched off', async () => {
  const { state, read, pass, set, sent } = await mount({ notifyFailures: true })
  await read()
  state.log = [failure('a', START)]
  await pass(5 * SECOND)
  state.log = [failure('b', START), ...state.log]
  await pass(5 * SECOND)
  await set('notifyFailures', false)
  await pass(5 * MINUTE)
  assert.equal(sent().length, 1)
})

test('misses no failure after the clock was set back', async () => {
  const { state, read, pass, sent } = await mount({ notifyFailures: true })
  state.log = [failure('old', START - MINUTE)]
  await read()
  state.set = -2 * HOUR
  await pass(MINUTE)
  assert.deepEqual(sent(), [])
  state.log = [...state.log, failure('new', state.now + state.set)]
  await pass(MINUTE)
  assert.equal(sent().length, 1)
})

// Waiting jobs

test('notifies once of a job that waits longer than set', async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true, waitMinutes: 10 })
  state.rows = [queued('old', START - HOUR)]
  await read()
  state.rows.push(queued('new', START))
  await pass(10 * MINUTE)
  assert.deepEqual(sent(), [])
  await pass(HOUR)
  assert.deepEqual(sent(), [{ title: '1 job is waiting long', body: 'Waiting 10m: Release build · studio' }])
})

test('another number of minutes applies at once, but not to jobs already over it', async () => {
  const { state, read, pass, set, sent } = await mount({ notifyWaits: true, waitMinutes: 30 })
  await read()
  state.rows = [queued('a', START)]
  await pass(8 * MINUTE)
  state.rows.push(queued('b', state.now))
  await set('waitMinutes', 5)
  assert.equal(state.fleetReads, 2)
  await pass(4 * MINUTE)
  assert.deepEqual(sent(), [])
  await pass(2 * MINUTE)
  assert.equal(sent().length, 1)
  // "a" was not told of, "b" was.
  await set('waitMinutes', 20)
  await pass(HOUR)
  assert.equal(sent().length, 2)
  assert.match(sent()[1]?.body ?? '', /^Waiting 20m: [^\n]*$/)
})

test('a job put back into the queue waits from then on', async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true })
  state.rows = [{ ...queued('ran', START - 3 * HOUR), kind: 'job' }]
  await read()
  state.rows = [queued('ran', START - 3 * HOUR), queued('unseen', START - 3 * HOUR, { requeues: 1 })]
  await pass(9 * MINUTE)
  assert.deepEqual(sent(), [])
  await pass(2 * MINUTE)
  assert.equal(sent().length, 1)
})

test("a job that shares another one's run is not waiting", async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true })
  await read()
  state.rows = [queued('follower', START, { shares: 'lead' })]
  await pass(HOUR)
  assert.deepEqual(sent(), [])
})

test("a job that stops sharing another one's run waits from then on", async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true })
  await read()
  state.rows = [queued('follower', START, { shares: 'lead' })]
  await pass(HOUR)
  state.rows = [queued('follower', START)]
  await pass(9 * MINUTE)
  assert.deepEqual(sent(), [])
  await pass(2 * MINUTE)
  assert.match(sent()[0]?.body ?? '', /^Waiting 10m: /)
})

test('a job that waited too long from the start is told of once it ran and waits too long again', async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true })
  const job = queued('a', START - HOUR)
  state.rows = [job]
  await read()
  await pass(HOUR)
  state.rows = [{ ...job, kind: 'job' }]
  await pass(MINUTE)
  state.rows = [queued('a', START - HOUR, { requeues: 1 })]
  await pass(9 * MINUTE)
  assert.deepEqual(sent(), [])
  await pass(2 * MINUTE)
  assert.equal(sent().length, 1)
})

test('a job that ran and was put back between two readings waits from then on', async () => {
  for (const kind of ['queue', 'job']) {
    const { state, read, pass, sent, worker } = await mount({ notifyWaits: true })
    await read()
    state.rows = [{ ...queued('a', START), kind }]
    await pass(MINUTE)
    state.now += 8 * HOUR
    state.rows = [queued('a', START, { requeues: 1 })]
    await read()
    await pass(9 * MINUTE)
    assert.deepEqual(sent(), [], kind)
    await pass(2 * MINUTE)
    assert.match(sent()[0]?.body ?? '', /^Waiting 10m: /)
    await worker.deactivate()
  }
})

test('setting the clock neither adds to a wait nor takes from it', async () => {
  for (const set of [8 * HOUR, -8 * HOUR]) {
    const { state, read, pass, sent, worker } = await mount({ notifyWaits: true })
    await read()
    state.rows = [queued('a', START)]
    await pass(5 * MINUTE)
    state.set = set
    await pass(4 * MINUTE)
    assert.deepEqual(sent(), [], `${set}`)
    await pass(2 * MINUTE)
    assert.match(sent()[0]?.body ?? '', /^Waiting 10m: /, `${set}`)
    await worker.deactivate()
  }
})

test('after a sleep, jobs get a minute to start before they count as waiting', async () => {
  const { state, read, pass, sent } = await mount({ notifyWaits: true })
  await read()
  state.rows = [queued('starts', START), queued('stays', START)]
  await pass(MINUTE)
  state.now += 8 * HOUR
  await read()
  await pass(30 * SECOND)
  state.rows = [queued('stays', START)]
  await pass(2 * MINUTE)
  assert.deepEqual(sent().map(({ title }) => title), ['1 job is waiting long'])
})

// Limits

const weekly = (used: number | null, hint = '3d 2h', day = 21) => ({
  name: 'Weekly',
  used,
  hint,
  tooltip: `Resets Mon ${day} Dec 17:49 CET`
})

test('notifies once of a limit, and again after it fell', async () => {
  const { state, readAccounts, sent } = await mount({ notifyLimits: true })
  for (const used of [80, 90, 95, 99]) {
    await readAccounts([weekly(used)])
    state.now += 10 * MINUTE
  }
  assert.deepEqual(sent(), [{ title: '1 limit is nearly used up', body: 'Claude Code · Work: Weekly 90%' }])
  await readAccounts([weekly(20)])
  state.now += 10 * MINUTE
  await readAccounts([weekly(91)])
  assert.equal(sent().length, 2)
})

test('a limit that goes up and down around 90% is told of once, until it fell below 85%', async () => {
  const { state, readAccounts, sent } = await mount({ notifyLimits: true })
  const counts = []
  for (const used of [89, 90, 89, 90, 85, 90, 84, 89, 90]) {
    await readAccounts([weekly(used)])
    state.now += 10 * MINUTE
    counts.push(sent().length)
  }
  assert.deepEqual(counts, [0, 1, 1, 1, 1, 1, 1, 1, 2])
})

test('a reset makes a limit new, however much of the next one is used', async () => {
  const { state, readAccounts, sent } = await mount({ notifyLimits: true })
  await readAccounts([weekly(50)])
  await readAccounts([weekly(92)])
  state.now += 4 * 24 * HOUR
  await readAccounts([weekly(87, '6d 2h', 28)])
  state.now += 10 * MINUTE
  await readAccounts([weekly(91, '6d 1h', 28)])
  assert.equal(sent().length, 2)
})

test('is silent on limits that were high at the first reading, or that were never seen lower', async () => {
  const { state, readAccounts, sent } = await mount({ notifyLimits: true })
  await readAccounts([weekly(95)])
  state.now += 10 * MINUTE
  await readAccounts([weekly(96), { name: 'Session', used: 97 }])
  assert.deepEqual(sent(), [])
})

test('unreadable readings and moved dates do not repeat it, a reset does', async () => {
  const { state, readAccounts, sent } = await mount({ notifyLimits: true })
  await readAccounts([weekly(50)])
  await readAccounts([weekly(92)])
  assert.equal(sent().length, 1)
  const later = async (meters: Row[], options = {}) => {
    state.now += 10 * MINUTE
    await readAccounts(meters, options)
  }
  await later([weekly(null)])
  await later([weekly(10)], { problem: { kind: 'timeout' } })
  await later([])
  await later([weekly(92, '3d 1h', 22)])
  await later([weekly(92, 'Due')])
  await later([weekly(92, '3d 1h', 22)])
  // As after a sleep while takt was answering: the date is the same.
  state.now += 8 * HOUR
  await readAccounts([weekly(92, '3d 1h', 22)])
  assert.equal(sent().length, 1)
  state.now += 4 * 24 * HOUR
  await readAccounts([weekly(93, '6d 2h', 28)])
  assert.equal(sent().length, 2)
})

test("names a single model's limit", async () => {
  const { readAccounts, sent } = await mount({ notifyLimits: true })
  await readAccounts([{ ...weekly(40), markers: [{ name: 'Opus', used: 80 }] }])
  await readAccounts([{ ...weekly(41), markers: [{ name: 'Opus', used: 93 }] }])
  assert.equal(sent()[0]?.body, 'Claude Code · Work: Weekly · Opus 93%')
})

test('reads accounts in the background only while that setting is on, and less while a panel does', async () => {
  const { state, readAccounts, set } = await mount({ notifyFailures: true, notifyWaits: true }, { accountsMs: 20 })
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  await pause(60)
  assert.equal(state.accountReads, 0)
  await set('notifyLimits', true)
  assert.equal(state.accountReads, 1)
  await pause(100)
  assert.ok(state.accountReads >= 3)
  await set('notifyLimits', false)
  const { accountReads } = state
  await readAccounts([weekly(10)])
  await pause(60)
  assert.equal(state.accountReads, accountReads)
})

// Orca

test('logs a refusal once, without naming the job', async () => {
  const answer = () => {
    throw hostError('rate_limited', 'too many: Failed: Unit tests · journal')
  }
  const { state, worker, read, pass, sent } = await mount({ notifyFailures: true }, { answer })
  await read()
  for (const id of ['a', 'b', 'c']) {
    state.log = [failure(id, state.now), ...state.log]
    await pass(2 * MINUTE)
  }
  assert.equal(sent().length, 3)
  assert.deepEqual(worker.logs, ['Orca did not show a notification: rate_limited'])
  state.answer = () => ({ delivered: false })
  state.log = [failure('d', state.now), ...state.log]
  await pass(2 * MINUTE)
  assert.equal(worker.logs.at(-1), 'Orca did not show a notification: not delivered')
})

test('stays within the lengths Orca allows', async () => {
  const { state, worker, read, sent } = await mount({ notifyFailures: true })
  await read()
  state.log = Array.from({ length: 9 }, (_, index) =>
    failure(`a${index}`, START, { title: 'x'.repeat(500) }, { project: 'y'.repeat(500) })
  )
  await read()
  assert.equal(sent().length, 1)
  assert.deepEqual(worker.refusals, [])
})
