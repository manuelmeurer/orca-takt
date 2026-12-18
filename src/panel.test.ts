import { afterEach, assert, test } from 'orca/testing'
import { demoAccounts, demoFleet } from './demo-data'
import { StubDocument, type StubElement } from './dom-stub'
import { ago, memory } from './format'
import { DEFAULTS, start } from './panel'
import { parseAccounts, parseFleet } from './parse'
import type { Accounts, Fleet, LogAnswer, ReadOptions, Snapshot } from './protocol'

const fleet: Snapshot<Fleet> = { data: parseFleet(demoFleet), fetchedAt: 1, problem: null }
const accounts: Snapshot<Accounts> = { data: parseAccounts(demoAccounts), fetchedAt: 1, problem: null }
const nothing = { data: null, fetchedAt: null, problem: null }

// A twentieth of the real ones.
const TIMES = { fleetMs: 100, accountsMs: 500, hiddenMs: 300, tickMs: 10, graceMs: 40, noticeMs: 60 }

let stop: (() => void) | undefined

const realNow = Date.now

// A failed test leaves its panel polling, which would keep the test run alive.
afterEach(() => {
  stop?.()
  Date.now = realNow
})

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

type Answers = { fleet?: Snapshot<Fleet>; accounts?: Snapshot<Accounts>; cached?: Snapshot<Fleet> }

async function show(answers: Answers = {}, { stored = new Map<string, string>(), hidden = false } = {}) {
  const state = {
    fleet,
    accounts,
    cached: nothing as Snapshot<Fleet>,
    ...answers,
    broken: false,
    log: async (id: string): Promise<LogAnswer> => ({ text: `log of ${id}`, isCut: false }),
    delay: async () => {}
  }
  const requests: string[] = []
  const page = new StubDocument()
  page.hidden = hidden
  const request = async (name: 'fleet' | 'accounts' | 'log', { cached, id }: ReadOptions & { id?: string }) => {
    if (name === 'log') {
      requests.push(`log ${id}`)
      return state.log(id ?? '')
    }
    if (cached)
      return name === 'fleet' ? state.cached : nothing
    requests.push(name)
    await state.delay()
    if (state.broken)
      throw new Error('worker stopped')
    return state[name]
  }
  Object.assign(globalThis, {
    document: page,
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value)
    },
    orca: { plugin: { request } }
  })
  stop?.()
  stop = start(TIMES).stop
  await pause(5)

  const elements = () => page.body.visible()
  const text = () => elements().filter(element => element.children.length === 0).map(element => element.textContent).join('\n')
  const find = (tag: string, content: string) => {
    const found = elements().find(element => element.tag === tag && element.textContent.includes(content))
    assert.ok(found, `${tag} with ${content}`)
    return found as StubElement
  }
  const toggle = (content: string) => {
    const details = find('summary', content).parent as StubElement
    if (details.open)
      details.removeAttribute('open')
    else
      details.setAttribute('open', '')
    details.ontoggle?.({ currentTarget: details })
    return details
  }
  /** Rows that an earlier test opened are still open. */
  const open = (content: string) => {
    if (!find('summary', content).parent?.open)
      toggle(content)
  }
  const labels = () => elements().flatMap(element => element.getAttribute('aria-label') ?? [])
  const count = (name: string) => requests.filter(request => request === name).length
  const change = async (json: object) => {
    state.fleet = { ...fleet, data: parseFleet(json) }
    await pause(130)
  }
  return { page, state, stored, elements, text, find, toggle, open, labels, count, change }
}

test('refreshes as often as documented', () => {
  assert.equal(DEFAULTS.fleetMs, 2_000)
  assert.equal(DEFAULTS.accountsMs, 10_000)
  assert.equal(DEFAULTS.hiddenMs, 15_000)
})

test('shows machines, their jobs, the queue and failures, and expands rows', async () => {
  const { text, toggle, labels, find } = await show()
  for (const expected of ['2 running · 1 queued', 'atlas', 'notebook', 'asleep', 'Waits for GPU memory', 'journal', '12G', '4m00s'])
    assert.ok(text().includes(expected), expected)
  assert.ok(labels().includes('CPU: 8 of 24 cores reserved · 72% busy, Unit tests 8'))
  assert.ok(labels().includes('NET history'))
  assert.ok(find('summary', 'Package app'))
  assert.ok(!text().includes('test-18'))
  toggle('Unit tests')
  assert.ok(text().includes('test-18'))
  toggle('Integration tests')
  assert.ok(text().includes('Needs 14G of GPU memory. 11G available on atlas.'))
})

test('an expanded job does not repeat its row', async () => {
  const { text, open } = await show()
  open('Unit tests')
  open('Integration tests')
  const lines = text().split('\n')
  assert.ok(lines.includes('test-18') && lines.includes('test-20'))
  for (const repeated of ['running', 'queued', 'Reserved · 8 cores · 12288 MB', 'engine · 8 cores · 16G asked'])
    assert.ok(!lines.includes(repeated), repeated)
  assert.equal(lines.filter(line => line === 'engine').length, 1)

  open('Package app')
  assert.match(text(), /failed · ended \d+/)
  assert.ok(text().includes('Exit code · 1'))
  assert.ok(text().includes('Reserved · 1 cores · 512 MB'))
})

test('numbers several graphics cards and names them', async () => {
  const { labels, elements } = await show()
  const titles = elements()
    .filter(element => element.textContent.startsWith('VRAM') && element.getAttribute('class') === 'label')
    .map(element => [element.textContent, element.getAttribute('title')])
  assert.deepEqual(titles, [['VRAM 1', 'RTX 4090'], ['VRAM 2', 'RTX A2000']])
  assert.ok(labels().includes('VRAM 1: RTX 4090, 12G of 24G used · 11G free, 1G kept back'))
})

test('shows what is kept free for the person at an Interactive machine', async () => {
  const { toggle, labels, elements } = await show()
  toggle('mini')
  assert.ok(labels().includes('CPU: 6 of 10 cores reserved · 2 kept · 41% busy, Xcode build 6, 2 kept for interactive use'))
  assert.ok(labels().includes('Memory: 4G of 16G reserved · 4G kept · 8.9G free, Xcode build 4G, 4G kept for interactive use'))
  const widths = elements()
    .filter(element => element.getAttribute('class') === 'held')
    .map(element => element.getAttribute('style'))
  assert.ok(widths.includes('width:20.00%'))
})

test('lists all readings in full, also those that do not fit in their box', async () => {
  const { toggle, text } = await show()
  assert.ok(!text().includes('MEM: 63%'))
  toggle('linux · amd64')
  assert.ok(text().includes('MEM: 63% · 23.5G free · pressure 0.0%'))
  assert.ok(text().includes('VRAM 2: RTX A2000'))
})

test('tells screen readers that a machine is ready', async () => {
  const { find } = await show()
  assert.equal(find('span', 'ready').getAttribute('class'), 'unseen')
})

test('keeps open rows, focus and elements through refreshes, also when rows move', async () => {
  const { page, state, find, toggle, text, count } = await show()
  const row = toggle('Xcode build')
  const summary = find('summary', 'Xcode build')
  summary.focus()
  const rows = [{ kind: 'job', id: 'new', title: 'New job', machine: 'mini' }, ...demoFleet.rows]
  state.fleet = { ...fleet, data: parseFleet({ ...demoFleet, rows }) }
  await pause(150)
  assert.ok(count('fleet') >= 2)
  assert.ok(text().includes('New job'))
  assert.equal(find('summary', 'Xcode build'), summary)
  assert.equal(page.activeElement, summary)
  assert.equal(row.getAttribute('open'), '')

  state.fleet = { ...fleet, data: parseFleet({ ...demoFleet, rows: [...rows].reverse() }) }
  await pause(150)
  assert.equal(page.activeElement, summary)
  assert.equal(row.getAttribute('open'), '')
})

test('keeps a job open and focused when it starts, and when it fails', async () => {
  const { page, find, toggle, change } = await show()
  const job = { id: 'moving', title: 'Moving job', facts: ['moving'] }
  const machine = { kind: 'machine', title: 'atlas' }
  await change({ rows: [machine, { ...job, kind: 'queue' }] })
  toggle('Moving job')
  find('summary', 'Moving job').focus()
  const isKept = () => {
    const summary = find('summary', 'Moving job')
    assert.equal(summary.parent?.open, true)
    assert.equal(page.activeElement, summary)
  }
  await change({ rows: [machine, { ...job, kind: 'job', machine: 'atlas' }] })
  isKept()
  await change({ rows: [machine], log: [{ ...job, badge: 'failed', at: Date.now() }] })
  assert.ok(find('ul', 'failed just now'))
  isKept()
  toggle('Moving job')
  await change({ rows: [machine, { ...job, kind: 'queue' }] })
  assert.equal(find('summary', 'Moving job').parent?.open, false)
})

test('leaves a machine the person closed closed', async () => {
  const { toggle, text, count } = await show()
  assert.equal(toggle('atlas').getAttribute('open'), null)
  await pause(150)
  assert.ok(count('fleet') >= 2)
  assert.ok(!text().includes('24 cores reserved'))
})

test('shows account usage, reset times and an empty state', async () => {
  const { find, text, elements } = await show()
  find('button', 'Accounts').onclick?.()
  await pause(20)
  assert.ok(text().includes('92%'))
  assert.ok(text().includes('Selected'))
  assert.ok(text().includes('Fable 72%'))
  const meter = demoAccounts.rows.find(row => row.title === 'Codex')?.meters[0]
  assert.ok(text().includes(meter?.tooltip ?? '?'))
  const dates = ['Resets Mon 21 Dec 17:49 CET', 'Fable: Resets Tue 22 Dec 09:00 CET', 'Updated 14:10']
  assert.ok(text().includes(dates.join('\n')))
  const readings = elements().flatMap(element => element.getAttribute('aria-valuetext') ?? [])
  assert.ok(readings.includes(`92% · ${meter?.hint} · ${meter?.tooltip}`))

  const empty = { ...accounts, data: { total: 0, accounts: [], empty: 'No usage readings yet.' } }
  const second = await show({ accounts: empty }, { stored: new Map([['view', 'accounts']]) })
  assert.ok(second.text().includes('No usage readings yet.'))
})

test('remembers the view, and switches it with the arrow keys', async () => {
  const { page, find, stored, count } = await show()
  const press = (key: string) =>
    page.activeElement.onkeydown?.({ key, preventDefault: () => {} })
  find('button', 'Fleet').focus()
  press('ArrowRight')
  assert.equal(page.activeElement, find('button', 'Accounts'))
  assert.equal(page.activeElement.getAttribute('aria-selected'), 'true')
  assert.equal(stored.get('view'), 'accounts')
  assert.equal(count('accounts'), 1)

  const again = await show({}, { stored })
  assert.ok(again.text().includes('Codex'))
  assert.equal(again.count('fleet'), 0)
})

test('explains each problem, with and without old data', async () => {
  const kinds = {
    missing: 'was not found',
    unreachable: "can't be reached",
    timeout: 'did not answer in time',
    'too-large': 'too large',
    invalid: 'could not be read',
    failed: 'reported an error'
  } as const
  for (const kind of Object.keys(kinds) as (keyof typeof kinds)[]) {
    const bare = await show({ fleet: { ...nothing, problem: { kind, message: 'the reason' } } })
    assert.ok(bare.text().includes(kinds[kind]), kind)
    assert.ok(bare.text().includes('the reason'))
    assert.ok(!bare.text().includes('Old data'))

    const old = await show({ fleet: { ...fleet, problem: { kind } } })
    assert.ok(old.text().includes(kinds[kind]), kind)
    assert.ok(old.text().includes('Old data, from'))
    assert.ok(old.text().includes('atlas'))
  }
})

test('refreshes while visible, and recovers when the worker comes back', async () => {
  const { state, text, count } = await show()
  assert.equal(count('fleet'), 1)
  state.broken = true
  await pause(130)
  assert.equal(count('fleet'), 2)
  assert.ok(text().includes('worker is not answering'))
  assert.ok(text().includes('atlas'))

  state.broken = false
  await pause(110)
  assert.ok(!text().includes('worker is not answering'))
})

test('refreshes slowly while the page reports itself as hidden, and at once when it no longer does', async () => {
  const { page, count } = await show({}, { hidden: true })
  assert.equal(count('fleet'), 1)
  await pause(200)
  assert.equal(count('fleet'), 1)
  await pause(150)
  assert.equal(count('fleet'), 2)
  await pause(110)
  page.hidden = false
  page.emit('visibilitychange')
  assert.equal(count('fleet'), 3)
})

test('keeps refreshing when the clock is set back, and marks what it had as old', async () => {
  const { state, text, count } = await show({ fleet: { ...fleet, fetchedAt: Date.now() } })
  Date.now = () => realNow() - 3_600_000
  let answer = () => {}
  state.delay = () => new Promise<void>(resolve => {
    answer = resolve
  })
  await pause(170)
  assert.equal(count('fleet'), 2)
  assert.ok(text().split('\n').includes('Old data'))
  answer()
})

test('updates the age of old data while it waits', async () => {
  const old = { ...fleet, fetchedAt: Date.now() - 6 * 60_000 + 250 }
  const { state, text } = await show({ fleet: old })
  state.delay = () => new Promise<void>(() => {})
  await pause(170)
  assert.ok(text().includes('Old data, from 5m ago'))
  await pause(130)
  assert.ok(text().includes('Old data, from 6m ago'))
})

test('reads accounts only while their view is selected', async () => {
  const { find, count } = await show()
  await pause(50)
  assert.equal(count('accounts'), 0)
  find('button', 'Accounts').onclick?.()
  const before = count('fleet')
  await pause(250)
  assert.equal(count('accounts'), 1)
  assert.equal(count('fleet'), before)
})

test('starts with the last answer, and marks it as old while its replacement takes long', async () => {
  const cached = { ...fleet, fetchedAt: Date.now() - 60_000 }
  let answer = () => {}
  const hanging = new Promise<void>(resolve => {
    answer = resolve
  })
  const { state, text, page } = await show({ cached, fleet: cached }, { hidden: true })
  assert.ok(text().includes('atlas'))
  state.fleet = { ...fleet, fetchedAt: Date.now() }
  state.delay = () => hanging
  await pause(110)
  page.hidden = false
  page.emit('visibilitychange')
  assert.ok(!text().includes('Old data'))
  await pause(80)
  assert.ok(text().includes('Old data, from 1m ago'))
  assert.ok(!text().includes('was not found'))
  answer()
  await pause(5)
  assert.ok(!text().includes('Old data'))
})

test('does not flash the old data mark when a read is quick', async () => {
  const old = { ...fleet, fetchedAt: Date.now() - 60_000 }
  const { state, text } = await show({ fleet: old })
  state.delay = () => pause(20)
  for (let check = 0; check < 40; check += 1) {
    assert.ok(!text().includes('Old data'))
    await pause(5)
  }
})

test('shows a placeholder before the first answer', async () => {
  const { labels, text } = await show({ fleet: nothing })
  assert.ok(labels().includes('Asking Takt'))
  assert.ok(!text().includes('running'))
})

test('counts what it does not show, and shows the hint Takt gives for an empty fleet', async () => {
  const rows = Array.from({ length: 130 }, (_, index) => ({ kind: 'queue', id: `job-${index}` }))
  const data = parseFleet({ rows, empty: 'Nothing here yet.' })
  const { text, find } = await show({ fleet: { ...fleet, data } })
  assert.ok(find('header', 'Queued').textContent.includes('130'))
  assert.ok(text().includes('80 more not shown'))
  assert.ok(text().includes('Nothing here yet.'))
})

test('shows running jobs whose machine is not listed', async () => {
  const data = parseFleet({ rows: [{ kind: 'job', title: 'Stray job', machine: 'gone' }] })
  const { text } = await show({ fleet: { ...fleet, data } })
  assert.ok(text().includes('Other running jobs'))
  assert.ok(text().includes('Stray job'))
})

test('says when a job failed, not how long it ran', async () => {
  const failure = { ...fleet.data!.failures[0]!, at: Date.now() - 5 * 60_000 - 1_000 }
  const { find } = await show({ fleet: { ...fleet, data: { ...fleet.data!, failures: [failure] } } })
  const row = find('summary', 'Package app').textContent
  assert.ok(row.includes('failed 5m ago · mini'))
  assert.ok(!row.includes('3m00s'))
})

/** Each test has its own titles, as rows that an earlier one opened are still open. */
function failing(title: string, id: string, minutesAgo: number, badge = 'failed') {
  return { id, title, badge, machine: 'mini', job: { project: 'studio' }, at: Date.now() - minutesAgo * 60_000 - 1_000 }
}

const answerWith = (...log: object[]) => ({ fleet: { ...fleet, data: parseFleet({ rows: [], log }) } })

test('loads a log when its row is opened, and only once', async () => {
  const { toggle, text, labels, count } = await show(answerWith(failing('Once', 'once-1', 5)))
  await pause(110)
  assert.equal(count('log once-1'), 0)
  toggle('Once')
  assert.ok(text().includes('Loading the log…'))
  await pause(5)
  assert.ok(text().includes('log of once-1'))
  assert.ok(labels().includes('End of the log of Once'))
  toggle('Once')
  toggle('Once')
  await pause(250)
  assert.ok(count('fleet') >= 3)
  assert.equal(count('log once-1'), 1)
})

test('keeps the same log element through refreshes, which keeps its scroll position', async () => {
  const { toggle, find, count } = await show(answerWith(failing('Scrolled', 'scrolled-1', 5)))
  toggle('Scrolled')
  await pause(5)
  const log = find('pre', 'log of scrolled-1')
  const before = count('fleet')
  await pause(130)
  assert.ok(count('fleet') > before)
  assert.equal(find('pre', 'log of scrolled-1'), log)
})

test('explains a log that is empty, gone, cut or unreadable', async () => {
  const { state, toggle, text } = await show(answerWith(failing('Odd', 'odd-1', 5)))
  const cases: [LogAnswer, string][] = [
    [{ problem: { kind: 'gone' } }, 'This log is gone'],
    [{ problem: { kind: 'timeout' } }, 'Could not load the log. Takt did not answer in time.'],
    [{ problem: { kind: 'failed', message: 'the reason' } }, 'the reason']
  ]
  for (const [answer, expected] of cases) {
    state.log = async () => answer
    toggle('Odd')
    await pause(5)
    assert.ok(text().includes(expected), expected)
    toggle('Odd')
  }
  state.log = async () => ({ text: '', isCut: false })
  toggle('Odd')
  await pause(5)
  assert.ok(text().includes('This log is empty'))

  const cut = await show(answerWith(failing('Cut', 'cut-1', 5)))
  cut.state.log = async () => ({ text: 'last line', isCut: true })
  cut.toggle('Cut')
  await pause(5)
  assert.ok(cut.text().includes('Earlier lines are left out'))
})

test('tries a failed or empty log again when its row is reopened, not on each refresh', async () => {
  const unreadable = async (): Promise<LogAnswer> => {
    throw new Error('worker stopped')
  }
  const cases = [
    [unreadable, 'worker is not answering'],
    [async (): Promise<LogAnswer> => ({ text: '', isCut: false }), 'This log is empty']
  ] as const
  for (const [first, expected] of cases) {
    const { state, toggle, text, count } = await show(answerWith(failing('Retried', 'retried-1', 5)))
    const { log } = state
    state.log = first
    toggle('Retried')
    await pause(250)
    assert.ok(text().includes(expected))
    assert.equal(count('log retried-1'), 1)
    state.log = log
    toggle('Retried')
    toggle('Retried')
    await pause(5)
    assert.ok(text().includes('log of retried-1'))
    assert.equal(count('log retried-1'), 2)
    toggle('Retried')
  }
})

test('words repeated failures, also when some were lost', async () => {
  const { find, toggle, text } = await show(
    answerWith(
      failing('Twice', 'twice-2', 18),
      failing('Twice', 'twice-1', 50),
      failing('Mixed', 'mixed-3', 20, 'lost'),
      failing('Mixed', 'mixed-2', 30),
      failing('Mixed', 'mixed-1', 40)
    )
  )
  assert.ok(find('summary', 'Twice').textContent.includes('failed 2× · 18m ago · mini'))
  assert.ok(find('summary', 'Mixed').textContent.includes('lost 1×, failed 2× · 20m ago · mini'))
  toggle('Mixed')
  assert.ok(text().includes('lost · ended 20m ago'))
  assert.ok(text().includes('Before that: failed 30m ago, failed 40m ago'))
})

test('a newer failure joins an open row, which shows its log and keeps the focus', async () => {
  const first = failing('Joined', 'joined-1', 5)
  const { page, state, find, toggle, text, count, change } = await show(answerWith(first))
  toggle('Joined')
  await pause(5)
  const summary = find('summary', 'Joined')
  summary.focus()
  let answer = () => {}
  state.log = id => new Promise(resolve => {
    answer = () => resolve({ text: `log of ${id}`, isCut: false })
  })
  await change({ rows: [], log: [first, failing('Joined', 'joined-2', 0)] })
  assert.equal(page.activeElement, summary)
  assert.equal(summary.parent?.open, true)
  assert.ok(summary.textContent.includes('failed 2× · just now'))
  assert.ok(!text().includes('log of joined-1'))
  answer()
  await pause(5)
  assert.ok(text().includes('log of joined-2'))
  assert.deepEqual([count('log joined-1'), count('log joined-2')], [1, 1])

  const region = page.body.visible().find(element => element.getAttribute('role') === 'region')
  region?.focus()
  await change({ rows: [], log: [first, failing('Joined', 'joined-3', 0)] })
  assert.notEqual(page.activeElement, region)
  assert.equal(page.activeElement.getAttribute('aria-label'), 'End of the log of Joined')
})

test('a job that fails while its row is open opens the row with its earlier failures', async () => {
  const before = failing('Again', 'again-1', 9)
  const { find, toggle, text, change, page } = await show(answerWith(before))
  const job = { ...failing('Again', 'again-2', 0), badge: 'running', kind: 'job' }
  await change({ rows: [job], log: [before] })
  const row = page.body.visible().find(element => element.id === 'job-again-2#0')?.parent as StubElement
  row.setAttribute('open', '')
  row.ontoggle?.({ currentTarget: row })
  find('summary', 'Again').focus()
  await change({ rows: [], log: [before, { ...job, badge: 'failed' }] })
  assert.equal(page.activeElement, find('summary', 'failed 2×'))
  assert.ok(text().includes('log of again-2'))
  toggle('Again')
  await pause(110)
  assert.equal(find('summary', 'Again').parent?.open, false)
})

test('copies the log and the job ID, and says whether it worked', async () => {
  const { page, state, find, toggle, text, stored } = await show(answerWith(failing('Copied job', 'copied-1', 5)))
  let answer = () => {}
  state.log = () => new Promise(resolve => {
    answer = () => resolve({ text: 'first\nsecond', isCut: false })
  })
  toggle('Copied job')
  const lines = () => text().split('\n')
  find('button', 'Copy log').onclick?.()
  assert.equal(page.clipboard, '')
  answer()
  await pause(5)
  find('button', 'Copy log').onclick?.()
  assert.equal(page.clipboard, 'first\nsecond')
  assert.ok(lines().includes('Copied'))
  await pause(80)
  assert.ok(!lines().includes('Copied'))
  find('button', 'Copy job ID').onclick?.()
  assert.equal(page.clipboard, 'copied-1')

  page.refusesCopy = true
  find('button', 'Copy log').onclick?.()
  assert.equal(page.clipboard, 'copied-1')
  assert.ok(lines().includes('Could not copy') && !lines().includes('Copied'))
  assert.deepEqual([...stored], [])
})

test('words how long ago something was', () => {
  const minute = 60_000
  const now = 100 * 24 * 60 * minute
  const cases = [
    [-minute, 'just now'],
    [59_999, 'just now'],
    [minute, '1m ago'],
    [60 * minute, '1h ago'],
    [23 * 60 * minute, '23h ago'],
    [48 * 60 * minute, '2d ago']
  ] as const
  for (const [age, expected] of cases)
    assert.equal(ago(now - age, now), expected)
})

test('words memory as Takt does', () => {
  assert.deepEqual([512, 4_096, 24_064].map(memory), ['512M', '4G', '23.5G'])
})
