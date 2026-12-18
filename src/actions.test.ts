// The whole way from a request to a stand-in program, never the installed takt.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mountWorker, test, type TestWorker } from 'orca/testing'
import { accountsJson, fleetJson, host, rows } from './action-data'
import { offersIn, safeId } from './offers'
import { DEFAULTS } from './panel'
import { parseAccounts, parseFleet } from './parse'
import type { Action, ActionState } from './protocol'
import { ACTION_MS, createTakt } from './takt'
import { deactivate, start } from './worker'

let folder = ''
let worker: TestWorker

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orca-takt-'))
})
afterEach(async () => {
  await worker?.deactivate()
  rmSync(folder, { recursive: true })
})

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function reading(view: 'fleet' | 'accounts', json: object): void {
  writeFileSync(join(folder, view), JSON.stringify(json))
}

/** `body` is what the program does with anything but a reading. */
async function mount(body = 'true', { isNew = false, ...options }: { isNew?: boolean; timeoutMs?: number } = {}) {
  reading('fleet', fleetJson)
  reading('accounts', accountsJson)
  const path = join(folder, 'takt')
  writeFileSync(join(folder, 'ran'), '')
  writeFileSync(
    path,
    `#!/bin/sh\n[ "$1" = panel ] && { echo "read $3" >> '${folder}/order'; exec cat '${folder}/'"$3"; }\n` +
      `for part in "$@"; do printf '<%s>' "$part"; done >> '${folder}/ran'; echo >> '${folder}/ran'; echo ran >> '${folder}/order'\n${body}\n`,
    { mode: 0o755 }
  )
  worker = await mountWorker({
    default: orca => start(orca, createTakt({ programs: [path], ...options }), async () => {}),
    deactivate
  })
  if (!isNew) {
    await worker.request('fleet')
    await worker.request('accounts')
  }
  writeFileSync(join(folder, 'order'), '')
  const read = (name: string) => readFileSync(join(folder, name), 'utf8').trim().split('\n').filter(Boolean)
  const settled = async (): Promise<ActionState> => {
    for (let tries = 0; tries < 400; tries += 1) {
      const state = await worker.request('action')
      if (state?.outcome)
        return state
      await pause(10)
    }
    throw new Error('the action did not end')
  }
  const act = (action: unknown) => worker.request('act', action as Action)
  return { act, settled, ran: () => read('ran'), order: () => read('order') }
}

const cancel: Action = { name: 'cancel', job: 'test-1', isRunning: true, isShared: false }
const impact = 'New launches only.'

const COMMANDS: [Action, string][] = [
  [cancel, '<cancel><test-1>'],
  [{ name: 'cancel', job: 'lint-2', isRunning: false, isShared: false }, '<cancel><lint-2>'],
  [{ name: 'wake', machine: 'dozing', hasCommand: false }, '<wake><dozing>'],
  [{ name: 'sleep', machine: 'idle', hasCommand: false }, '<sleep><idle>'],
  [{ name: 'jobs', machine: 'busy', on: false, isBusy: true }, '<machine><set><busy><--jobs><off>'],
  [{ name: 'autoSleep', machine: 'idle', on: true }, '<machine><set><idle><--auto-sleep><on>'],
  [{ name: 'interactive', machine: 'base', on: true }, '<machine><set><base><--interactive><on>'],
  [{ name: 'account', provider: 'codex', account: 'home', impact }, '<accounts><use><codex><home>'],
  [{ name: 'autoSwitch', provider: 'codex', on: true, impact }, '<accounts><auto><codex><on>']
]

test('runs each action with its own command, between two readings', async () => {
  for (const [action, command] of COMMANDS) {
    const { act, settled, ran, order } = await mount()
    const started = await act(action)
    assert.ok('id' in started && !started.outcome, command)
    assert.equal((await settled()).outcome?.kind, 'done', command)
    assert.deepEqual(ran(), [command])
    await pause(60)
    const view = command.startsWith('<accounts>') ? 'accounts' : 'fleet'
    assert.deepEqual(order().slice(0, 3), [`read ${view}`, 'ran', `read ${view}`], command)
    assert.deepEqual(worker.logs, [])
    await worker.deactivate()
  }
})

test('runs nothing that its reading does not offer, whatever the panel sends', async () => {
  const { act, ran, order } = await mount()
  const inputs: unknown[] = [
    undefined, null, 7, 'cancel', [], {}, [cancel], ['cancel', 'test-1'],
    { name: 'drain' }, { name: 'gc' }, { name: 'remove', machine: 'idle' }, { name: 'constructor' },
    { name: 'cancel' },
    { name: 'cancel', job: 'other-1', isRunning: true, isShared: false },
    { name: 'cancel', job: '--help', isRunning: true, isShared: false },
    { name: 'cancel', job: 'test-1; touch x', isRunning: true, isShared: false },
    { name: 'cancel', job: ['test-1'], isRunning: true, isShared: false },
    { name: 'cancel', job: 'test-1', isRunning: false, isShared: false },
    { ...cancel, extra: '--verbose' },
    { name: 'wake', machine: 'idle', hasCommand: false },
    { name: 'sleep', machine: 'idle', hasCommand: true },
    { name: 'sleep', machine: 'base', hasCommand: false },
    { name: 'sleep', machine: 'busy', hasCommand: false },
    { name: 'sleep', machine: 'dozing', hasCommand: false },
    { name: 'autoSleep', machine: 'base', on: true },
    { name: 'jobs', machine: 'busy', on: '--jobs', isBusy: true },
    { name: 'jobs', machine: 'busy', on: true, isBusy: true },
    { name: 'jobs', machine: 'busy', on: false, isBusy: false },
    { name: 'account', provider: 'codex', account: 'work', impact },
    { name: 'account', provider: 'codex', account: 'home', impact: 'Nothing happens.' },
    { name: 'autoSwitch', provider: 'claude', on: true, impact }
  ]
  for (const input of inputs) {
    const answer = await act(input)
    assert.ok('kind' in answer && answer.kind === 'changed', JSON.stringify(input))
  }
  assert.deepEqual([ran(), order()], [[], []])
  assert.equal(await worker.request('action'), null)
})

test('looks again right before, and stops when something changed meanwhile', async () => {
  const without = (id: string) => ({ ...fleetJson, rows: rows.filter(row => !('id' in row) || row.id !== id), log: [] })
  const started = { ...rows[4], id: 'new-3', machine: 'idle' }
  const cases: [Action, 'fleet' | 'accounts', object][] = [
    [cancel, 'fleet', without('test-1')],
    [{ name: 'sleep', machine: 'idle', hasCommand: false }, 'fleet', { ...fleetJson, rows: [...rows, started] }],
    [{ name: 'jobs', machine: 'idle', on: false, isBusy: false }, 'fleet', { ...fleetJson, rows: [...rows, started] }],
    [{ name: 'account', provider: 'codex', account: 'home', impact }, 'accounts', { rows: [{ ...accountsJson.rows[1], switch: undefined, badge: 'Selected' }] }]
  ]
  for (const [action, view, next] of cases) {
    const { act, settled, ran } = await mount()
    reading(view, next)
    await act(action)
    assert.equal((await settled()).outcome?.kind, 'changed', action.name)
    assert.deepEqual(ran(), [])
    await worker.deactivate()
  }
})

test('does nothing when Takt cannot be read right before', async () => {
  const { act, settled, ran } = await mount()
  writeFileSync(join(folder, 'takt'), `#!/bin/sh\n[ "$1" = panel ] || echo ran >> '${folder}/ran'\necho 'takt: coordinator unavailable' >&2; exit 1`, { mode: 0o755 })
  await act(cancel)
  const { outcome } = await settled()
  assert.deepEqual([outcome?.kind, outcome?.message], ['unread', 'coordinator unavailable'])
  assert.deepEqual(ran(), [])
})

test('does not trust a reading that began before the action', async () => {
  const { act, settled, ran } = await mount()
  const path = join(folder, 'takt')
  const program = readFileSync(path, 'utf8')
  writeFileSync(path, `#!/bin/sh\ncat '${folder}/fleet'; sleep 0.2`, { mode: 0o755 })
  const before = worker.request('fleet')
  await pause(100)
  reading('fleet', { ...fleetJson, rows: rows.slice(0, 4), log: [] })
  writeFileSync(path, program, { mode: 0o755 })
  await act(cancel)
  assert.equal((await settled()).outcome?.kind, 'changed')
  assert.deepEqual(ran(), [])
  assert.equal((await before).data?.running.length, 1)
})

test('runs one action at a time, also for two requests at once', async () => {
  const { act, settled, ran } = await mount('sleep 0.2')
  const answers = await Promise.all([act(cancel), act(cancel), act({ name: 'wake', machine: 'dozing', hasCommand: false })])
  assert.deepEqual(answers.map(answer => ('kind' in answer ? answer.kind : 'started')), ['started', 'busy', 'busy'])
  await settled()
  assert.equal(ran().length, 1)
  assert.ok('id' in (await act({ name: 'wake', machine: 'dozing', hasCommand: false })))
  await settled()
  assert.equal(ran().length, 2)
})

test("passes on why Takt refused, and writes neither that nor a job's name to its log", async () => {
  const { act, settled, ran } = await mount("echo 'takt: versions differ' >&2; echo 'takt: idle may not sleep other machines' >&2; exit 1")
  await act({ name: 'sleep', machine: 'idle', hasCommand: false })
  const { outcome } = await settled()
  assert.deepEqual([outcome?.kind, outcome?.message], ['refused', 'idle may not sleep other machines'])
  await pause(50)
  assert.equal(ran().length, 1)
  assert.deepEqual(worker.logs, [])
})

test('does not call an action failed when its end is not known, nor tries it again', async () => {
  const cases = [
    ['exec sleep 5', { timeoutMs: 400 }],
    ['kill -9 $$', {}],
    ["echo \"takt: can't reach the coordinator\" >&2; exit 4", {}]
  ] as const
  for (const [body, options] of cases) {
    const { act, settled, ran } = await mount(body, options)
    await act({ name: 'wake', machine: 'dozing', hasCommand: false })
    assert.equal((await settled()).outcome?.kind, 'unknown', body)
    await pause(50)
    assert.equal(ran().length, 1)
    await worker.deactivate()
  }
})

test('says when a job had ended by itself, although Takt says it cancelled it', async () => {
  const { act, settled } = await mount()
  for (const [badge, kind] of [['done', 'ended'], ['cancelled', 'done']] as const) {
    reading('fleet', fleetJson)
    await worker.request('fleet')
    const path = join(folder, 'takt')
    const ended = JSON.stringify({ ...fleetJson, rows: rows.slice(0, 4), log: [{ ...fleetJson.log[0], badge }] })
    writeFileSync(path, `#!/bin/sh\n[ "$1" = panel ] && exec cat '${folder}/'"$3"\necho '${ended}' > '${folder}/fleet'`, { mode: 0o755 })
    await act(cancel)
    assert.equal((await settled()).outcome?.kind, kind)
  }
})

test('keeps how it ended until the panel has seen it', async () => {
  const { act, settled } = await mount()
  await act(cancel)
  const { id } = await settled()
  assert.equal((await worker.request('action', { seen: id - 1 }))?.id, id)
  assert.equal(await worker.request('action', { seen: id }), null)
  // Another panel may have started it, and still wait for it.
  assert.equal((await worker.request('action', { id }))?.outcome?.kind, 'done')
  await act({ name: 'wake', machine: 'dozing', hasCommand: false })
  assert.equal((await worker.request('action', { id }))?.action.name, 'cancel')
  assert.equal((await settled()).action.name, 'wake')
  assert.equal(await worker.request('action', { id: 1 }), null)
})

test('reads first when it was started again and the panel still shows its offers', async () => {
  const account: Action = { name: 'account', provider: 'codex', account: 'home', impact }
  const { act, settled, ran } = await mount('true', { isNew: true })
  assert.ok('id' in (await act(account)))
  assert.equal((await settled()).outcome?.kind, 'done')
  assert.equal(ran().length, 1)
  await worker.deactivate()

  const unread = await mount('true', { isNew: true })
  writeFileSync(join(folder, 'accounts'), 'no JSON')
  const answer = await unread.act(account)
  assert.ok('kind' in answer && answer.kind === 'unread')
  assert.deepEqual(unread.ran(), [])
})

test('waits longer than Takt does for a machine to wake, and the panel longer still', () => {
  const takt = 5 * 60_000
  assert.ok(ACTION_MS.wake > takt)
  assert.ok(DEFAULTS.giveUpMs > ACTION_MS.wake + 4 * 12_000)
})

const names = (json: object, title: string) =>
  offersIn(parseFleet(json)).flatMap(({ action, target }) => (target === title ? [action.name] : []))
const alone = (title: unknown, extra: object = {}, json: object = { admin: true }) => ({ ...json, rows: [{ kind: 'machine', title, badge: 'ready', host: { ...host, ...extra } }] })

test('offers for a machine only what Takt says is possible', () => {
  const settings = ['jobs', 'autoSleep', 'interactive']
  const cases: [object, object, string[]][] = [
    [{}, { admin: true }, ['sleep', ...settings]],
    [{}, {}, ['sleep']],
    [{ coordinator: true }, { admin: true }, ['jobs', 'interactive']],
    [{ coordinator: undefined }, { admin: true }, ['jobs', 'interactive']],
    [{ sleep_block: 'no cable' }, { admin: true }, ['jobs', 'interactive']],
    [{ sleep_block: 'no cable', auto_sleep: true }, { admin: true }, settings],
    [{ online: false }, {}, []],
    [{ online: false, can_wake: true }, {}, ['wake']],
    [{ online: undefined, can_wake: true }, {}, []],
    [{ paused: undefined, interactive: 'no', auto_sleep: 1 }, { admin: true }, ['sleep']]
  ]
  for (const [extra, json, expected] of cases)
    assert.deepEqual(names(alone('m', extra, json), 'm'), expected, JSON.stringify([extra, json]))
  assert.deepEqual(names({ rows: [{ kind: 'machine', title: 'm' }] }, 'm'), [])
})

test('offers nothing for a name that could be taken for an option', () => {
  for (const title of ['--jobs', '-v', '', ' m', 'a\nb', 'a\u202eb', 7, 'x'.repeat(101)])
    assert.deepEqual(offersIn(parseFleet(alone(title))), [], String(title))
  assert.equal(names(alone("Sam's Mac mini (2)"), "Sam's Mac mini (2)").length, 4)
  for (const id of ['--help', '-f', 'a b', '../x', 'a;b', '$(x)', 7, undefined])
    assert.equal(safeId(id), undefined)
  for (const field of ['provider', 'account'])
    assert.deepEqual(offersIn(parseAccounts({ rows: [{ ...accountsJson.rows[1], [field]: '--auto' }] })), [])
})

test('offers to cancel only jobs that are running or queued', () => {
  const states = ['running', 'queued', 'done', 'failed', 'lost', 'cancelled', 'new state', undefined]
  const log = states.map(badge => ({ kind: 'recent', id: `${badge}-1`, title: `${badge}`, badge }))
  const event = { kind: 'event', id: '3', title: 'event', badge: 'running' }
  const targets = offersIn(parseFleet({ rows: [], log: [...log, event] })).map(({ target }) => target)
  assert.deepEqual(targets.sort(), ['queued', 'running'])
})

test('offers for accounts only what Takt says is possible, with its consequence', () => {
  const of = (extra: object) => offersIn(parseAccounts({ rows: [{ ...accountsJson.rows[1], switch: undefined, ...extra }] })).map(({ action }) => action.name)
  assert.deepEqual(of({}), [])
  assert.deepEqual(of({ switch: true }), ['account'])
  assert.deepEqual(of({ switch: true, reauth: true }), [])
  assert.deepEqual(of({ switch: true, impact: undefined }), [])
  assert.deepEqual(of({ auto: true }), ['autoSwitch'])
  assert.deepEqual(of({ auto: 'on', switch: 'yes' }), [])
})
