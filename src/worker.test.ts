import type { OrcaWorkerApi } from 'orca/worker'
import { afterEach, assert, mockHost, mountWorker, test, type MockHost, type TestWorker } from 'orca/testing'
import { demoAccounts, demoFleet } from './demo-data'
import { parseJobs } from './notify-jobs'
import { parseAccounts, parseFleet } from './parse'
import type { Fleet, Problem, ReadOptions, Snapshot } from './protocol'
import { deactivate, start } from './worker'

const good: Snapshot<Fleet> = { data: parseFleet(demoFleet), fetchedAt: 1, problem: null }

let mounted: TestWorker | undefined

// A failed test leaves its worker's timer running, which would keep the test run alive.
afterEach(() => mounted?.deactivate())

type Options = { open?: () => Promise<void>; backgroundMs?: number; slowMs?: number; host?: MockHost }

async function mount(options: Options = {}) {
  const state = { fleet: good, reads: 0, delay: Promise.resolve(), logIds: [] as unknown[], jobs: parseJobs(demoFleet), accountReads: 0 }
  const takt = {
    fleet: async ({ cached }: ReadOptions = {}) => {
      if (cached)
        return good
      state.reads += 1
      await state.delay
      return state.fleet
    },
    jobs: () => state.jobs,
    accounts: async ({ cached }: ReadOptions = {}) => {
      state.accountReads += cached ? 0 : 1
      return { data: parseAccounts(demoAccounts), fetchedAt: 1, problem: null }
    },
    log: async (id: unknown) => {
      state.logIds.push(id)
      return { text: 'a secret', isCut: false }
    },
    change: async () => ({ kind: 'refused' as const, message: 'a secret' })
  }
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) =>
      start(orca, takt, options.open ?? (async () => {}), options),
    deactivate
  }, { host: options.host })
  mounted = worker
  const finish = async () => {
    await worker.deactivate()
    mounted = undefined
    assert.deepEqual(worker.refusals, [])
  }
  const items = () =>
    worker.host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  return { worker, state, finish, items }
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('answers the panel and shows the counts in the status bar once', async () => {
  const { worker, finish } = await mount()
  assert.deepEqual(await worker.request('fleet'), good)
  await worker.request('fleet')
  assert.equal((await worker.request('accounts')).data?.accounts.length, 4)
  assert.deepEqual(worker.host.callsOf('statusBar.update'), [
    {
      id: 'fleet',
      text: '2 running · 1 queued',
      tone: 'neutral',
      tooltip: 'Takt: 3 hosts · 2 running · 1 queued'
    }
  ])
  await finish()
})

test('answers a cached request without reading Takt', async () => {
  const { worker, state, finish } = await mount()
  const { reads } = state
  assert.deepEqual(await worker.request('fleet', { cached: true }), good)
  assert.equal(state.reads, reads)
  await finish()
})

test('answers with a log, and writes none of it to its own', async () => {
  const { worker, state, finish } = await mount()
  assert.deepEqual(await worker.request('log', { id: 'build-17' }), { text: 'a secret', isCut: false })
  assert.deepEqual(state.logIds, ['build-17'])
  assert.deepEqual(worker.logs, [])
  await finish()
})

test('never shows old counts: names the problem, and says when it stops updating', async () => {
  const { worker, state, finish, items } = await mount()
  const problem: Problem = { kind: 'unreachable', message: 'coordinator unavailable' }
  state.fleet = { ...good, problem }
  assert.deepEqual(await worker.request('fleet'), { ...good, problem })
  await finish()
  const texts = items().map(item => item.text)
  assert.deepEqual(texts, ['2 running · 1 queued', 'Takt unreachable', 'Takt'])
})

test('reads the fleet in the background until it stops', async () => {
  const { state, finish } = await mount({ backgroundMs: 10 })
  await pause(100)
  assert.ok(state.reads > 2)
  await finish()
  const { reads } = state
  await pause(50)
  assert.equal(state.reads, reads)
})

test('the command opens the panel, and fails visibly when it cannot', async () => {
  let opened = 0
  const working = await mount({
    open: async () => {
      opened += 1
    }
  })
  await working.worker.command('open')
  assert.equal(opened, 1)
  await working.finish()

  const broken = await mount({
    open: async () => {
      throw new Error('no_workspace')
    }
  })
  await assert.rejects(broken.worker.command('open'))
  assert.match(broken.worker.logs.join(), /no_workspace/)
  await broken.finish()
})

test('cuts long tooltips, which Orca would refuse', async () => {
  const { worker, state, finish, items } = await mount()
  state.fleet = { ...good, problem: { kind: 'failed', message: 'x'.repeat(300) } }
  await worker.request('fleet')
  assert.equal(items().at(-1)?.text, 'Takt error')
  assert.equal(items().at(-1)?.tooltip.length, 256)
  await finish()
})

test('counts all jobs, also those the panel does not list', async () => {
  const { worker, state, finish, items } = await mount()
  const rows = ['job', 'queue', 'queue'].flatMap(kind => Array.from({ length: 70 }, () => ({ kind })))
  state.fleet = { ...good, data: parseFleet({ rows }) }
  await worker.request('fleet')
  assert.equal(items().at(-1)?.text, '70 running · 140 queued')
  await finish()
})

test('stops showing counts while a read takes long', async () => {
  const { worker, state, finish, items } = await mount({ slowMs: 20 })
  await worker.request('fleet')
  state.delay = pause(100).then(() => undefined)
  const answer = worker.request('fleet')
  await pause(60)
  assert.equal(items().at(-1)?.text, 'Waiting for Takt')
  await answer
  assert.equal(items().at(-1)?.text, '2 running · 1 queued')
  await finish()
})

test('notifies of a failure found in the background, and reads no accounts for it', async () => {
  const host = mockHost({
    settings: { notifyFailures: true },
    results: { 'statusBar.update': { ok: true }, 'notifications.show': { delivered: true } }
  })
  const { state, finish } = await mount({ host, backgroundMs: 10 })
  await pause(100)
  assert.deepEqual(host.callsOf('notifications.show'), [])
  const [old] = state.jobs.failed
  assert.ok(old)
  state.jobs = { ...state.jobs, failed: [{ ...old, id: 'build-18', endedAt: Date.now() }, old] }
  await pause(100)
  assert.deepEqual(host.callsOf('notifications.show'), [
    { title: '1 job failed', body: 'Failed: Package app · studio' }
  ])
  assert.equal(state.accountReads, 0)
  await finish()
})
