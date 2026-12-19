import { assert, test } from 'orca/testing'
import { accountsJson, fleetJson, job, rows } from './action-data'
import { accounts, fleet, pause, show } from './panel-stub'
import { parseAccounts, parseFleet } from './parse'
import type { ActionState, Outcome } from './protocol'

const ready = { fleet: { ...fleet, data: parseFleet(fleetJson) }, accounts: { ...accounts, data: parseAccounts(accountsJson) } }

async function panel(options = {}) {
  const shown = await show(ready, options)
  const { find, text } = shown
  const press = (label: string) => find('button', label).onclick?.()
  const strip = () => find('footer', '').textContent
  const labelled = (label: string) => shown.elements().find(element => element.getAttribute('aria-label') === label)
  /** Opens the question about the running job, and waits until it can be answered. */
  const ask = async () => {
    shown.open('Unit tests')
    const button = labelled('Cancel job: Unit tests')
    button?.focus()
    button?.onclick?.()
    await pause(40)
  }
  const confirm = () => {
    const button = shown.page.getElementById('action-confirm')
    assert.ok(button, 'a question')
    button.onclick?.()
  }
  const end = async (outcome: Omit<Outcome, 'endedAt'>) => {
    assert.ok(shown.state.action)
    shown.state.action = { ...shown.state.action, outcome: { ...outcome, endedAt: Date.now() } }
    await pause(40)
  }
  return { ...shown, press, strip, labelled, ask, confirm, end, text }
}

const OPENER = 'job-test-1#0-cancel'

test('shows actions only in opened rows', async () => {
  const { elements, open, toggle, labelled } = await panel()
  const buttons = () => elements().filter(element => element.tag === 'button' && element.getAttribute('aria-haspopup')).length
  assert.equal(buttons(), 0)
  open('Unit tests')
  assert.equal(buttons(), 1)
  toggle('Unit tests')
  toggle('dozing')
  assert.ok(labelled('Wake dozing'))
  assert.equal(buttons(), 1)
})

test('asks first: names the job and what happens, with the focus on the safe answer', async () => {
  const { acts, ask, strip, focused, labelled } = await panel()
  await ask()
  for (const expected of ['Cancel Unit tests?', 'engine · requested by Claude Code · test-1', 'stopped on busy', 'Keep job'])
    assert.ok(strip().includes(expected), expected)
  assert.equal(focused(), 'action-keep')
  assert.ok(labelled('Cancel job: Unit tests'))
  assert.deepEqual(acts, [])
})

test('ignores a second press that comes too soon for an answer', async () => {
  const { page, acts, labelled, open } = await panel()
  open('Unit tests')
  labelled('Cancel job: Unit tests')?.onclick?.()
  page.getElementById('action-confirm')?.onclick?.()
  page.getElementById('action-keep')?.onclick?.()
  await pause(5)
  assert.deepEqual(acts, [])
  assert.ok(page.getElementById('action-confirm'))
})

test('closes with Escape or the safe answer, and gives the focus back', async () => {
  const { acts, ask, press, pressKey, focused, strip } = await panel()
  for (const close of [() => pressKey('Escape'), () => press('Keep job')]) {
    await ask()
    close()
    assert.equal(strip(), '')
    assert.equal(focused(), OPENER)
  }
  assert.deepEqual(acts, [])
})

test('drops a question that stays unanswered, or whose view is left', async () => {
  const { acts, ask, strip, press, focused } = await panel()
  await ask()
  await pause(400)
  assert.equal(strip(), '')
  assert.equal(focused(), OPENER)
  await ask()
  press('History')
  assert.equal(strip(), '')
  assert.deepEqual(acts, [])
})

test('keeps the question, its elements and the focus through refreshes', async () => {
  const { page, ask, count, change, find, focused } = await panel()
  await ask()
  const before = count('fleet')
  const [strip, button] = [find('footer', ''), page.getElementById('action-confirm')]
  await change({ ...fleetJson, rows: [job('job', 'new-9', 'Newcomer', 'busy'), ...rows] })
  assert.ok(count('fleet') > before)
  // Not `equal`, which would print the whole page when it fails.
  assert.ok(find('footer', '') === strip)
  assert.ok(page.getElementById('action-confirm') === button)
  assert.equal(focused(), 'action-keep')
})

test('drops the question when its job is gone or goes back to the queue', async () => {
  const gone = { ...fleetJson, rows: rows.slice(0, 4), log: [] }
  const requeued = { ...gone, rows: [...gone.rows, job('queue', 'test-1', 'Unit tests')] }
  for (const next of [gone, requeued]) {
    const { page, acts, ask, change, strip, focused } = await panel()
    await ask()
    await change(next)
    assert.ok(!page.getElementById('action-confirm'))
    assert.ok(strip().includes('Could not cancel Unit tests') && strip().includes('Nothing was changed'))
    assert.ok([OPENER, 'fleet-tab'].includes(focused()), focused())
    assert.deepEqual(acts, [])
  }
})

test('drops the question when what it says is no longer so', async () => {
  const { page, ask, change, strip } = await panel()
  await ask()
  assert.ok(strip().includes('stopped on busy'))
  await change({ ...fleetJson, rows: [...rows.slice(0, 4), job('job', 'test-1', 'Unit tests', 'idle')] })
  assert.ok(!page.getElementById('action-confirm'))
  assert.ok(strip().includes('Could not cancel Unit tests') && strip().includes('Nothing was changed'))
})

test("says that a job which shares the cancelled one's run then runs by itself", async () => {
  const { ask, change, strip, press } = await panel()
  await ask()
  assert.ok(!strip().includes('shares its run'))
  press('Keep job')
  const sharer = job('queue', 'test-9', 'Unit tests again')
  await change({ ...fleetJson, rows: [...rows, { ...sharer, job: { ...sharer.job, shares: 'test-1' } }] })
  await ask()
  assert.ok(strip().includes('Another job shares its run'))
})

test('sends the confirmed action once, says that it runs, and blocks the others', async () => {
  const { acts, ask, confirm, strip, labelled, open, toggle, end, count, press, focused, page } = await panel()
  await ask()
  const button = page.getElementById('action-confirm')
  confirm()
  button?.onclick?.()
  await pause(5)
  assert.deepEqual(acts, [{ name: 'cancel', job: 'test-1', isRunning: true, isShared: false }])
  assert.equal(focused(), 'action-strip')
  press('Accounts')
  press('Fleet')
  await pause(120)
  assert.ok(strip().includes('Cancelling'))
  open('dozing')
  const wake = labelled('Wake dozing')
  assert.equal(wake?.getAttribute('aria-disabled'), 'true')
  wake?.onclick?.()
  assert.ok(!page.getElementById('action-confirm'))
  const before = count('fleet')
  await end({ kind: 'done' })
  assert.ok(strip().includes('Cancelled'))
  assert.ok(count('fleet') > before)
  assert.equal(labelled('Wake dozing')?.getAttribute('aria-disabled'), null)
  await pause(110)
  assert.equal(strip(), '')
  toggle('dozing')
})

test('reads again as soon as an action ended', async () => {
  // Hidden, as the next regular reading is then too far off to pass for it.
  const { ask, confirm, end, count } = await panel({ hidden: true })
  await ask()
  confirm()
  await pause(5)
  const before = count('fleet')
  await end({ kind: 'done' })
  assert.equal(count('fleet'), before + 1)
})

test("shows Takt's message until it is closed, and then tells the worker", async () => {
  const { ask, confirm, end, strip, seen, press, focused } = await panel()
  await ask()
  confirm()
  await pause(5)
  await end({ kind: 'refused', message: 'only its own jobs' })
  assert.ok(strip().includes('Could not cancel') && strip().includes('only its own jobs'))
  assert.equal(focused(), OPENER)
  await pause(150)
  assert.ok(strip().includes('only its own jobs'))
  press('Close')
  assert.equal(strip(), '')
  assert.deepEqual(seen, [7])
})

test('calls an action without a clear answer unclear, not failed', async () => {
  const isUnclear = (strip: string) => {
    assert.ok(strip.includes('Not clear whether this worked') && strip.includes('Check before you try again'))
    assert.ok(!strip.includes('Could not'))
  }
  const timedOut = await panel()
  await timedOut.ask()
  timedOut.confirm()
  await pause(5)
  await timedOut.end({ kind: 'unknown' })
  isUnclear(timedOut.strip())

  const restarted = await panel()
  await restarted.ask()
  restarted.confirm()
  await pause(5)
  restarted.state.action = null
  await pause(40)
  isUnclear(restarted.strip())
  assert.ok(restarted.strip().includes('The plugin was started again'))

  const silent = await panel()
  await silent.ask()
  silent.confirm()
  await pause(5)
  silent.state.broken = true
  await pause(100)
  assert.ok(silent.strip().includes('Cancelling'))
  await pause(250)
  isUnclear(silent.strip())
  assert.equal(silent.acts.length, 1)
})

test('finds an action that started although its answer was lost', async () => {
  const { state, acts, ask, confirm, strip } = await panel()
  const { act } = state
  state.act = async action => {
    await act(action)
    throw new Error('timeout')
  }
  await ask()
  confirm()
  await pause(30)
  assert.ok(strip().includes('Cancelling'))
  assert.equal(acts.length, 1)

  state.action = null
  const lost = await panel()
  lost.state.act = async () => {
    throw new Error('timeout')
  }
  await lost.ask()
  lost.confirm()
  await pause(30)
  assert.ok(lost.strip().includes('Not clear whether this worked'))
})

test('says when another action was already running', async () => {
  const { state, ask, confirm, strip } = await panel()
  state.act = async () => ({ kind: 'busy', endedAt: Date.now() })
  await ask()
  confirm()
  await pause(5)
  assert.ok(strip().includes('Another change is still running') && strip().includes('Nothing was changed'))
})

test('opens with the action that runs, or that just ended', async () => {
  const running: ActionState = { id: 3, action: { name: 'wake', machine: 'dozing', hasCommand: false }, target: 'dozing', startedAt: Date.now() }
  // As when Orca loads the panel again.
  const again = await show({ ...ready, action: running })
  assert.ok(again.text().includes('Waking dozing'))
  again.state.action = { ...running, outcome: { kind: 'done', endedAt: Date.now() } }
  await pause(40)
  assert.ok(again.text().includes('dozing is awake'))
  const old = await show({ ...ready, action: { ...running, outcome: { kind: 'refused', endedAt: Date.now() - 3_600_000 } } })
  assert.ok(!old.text().includes('Could not wake'))
})

test('moves the focus on when a cancelled job takes its button along', async () => {
  const { ask, press, change, focused } = await panel()
  await ask()
  press('Keep job')
  assert.equal(focused(), OPENER)
  await change({ ...fleetJson, rows: rows.slice(0, 4), log: [] })
  assert.equal(focused(), 'fleet-tab')
})

test("explains each of a machine's actions, and shows the settings' state", async () => {
  const { text, labelled, strip, press, find } = await panel()
  const answers: [string, string, string[]][] = [
    ['busy', 'Turn off jobs on busy', ['go back to the queue and start over']],
    ['busy', 'Turn on Interactive mode on busy', ['2 cores and 4G of memory', 'lowest priority']],
    ['idle', 'Put to sleep: idle', ['Everything on it pauses', 'Takt may wake it']],
    ['idle', 'Turn on automatic sleep for idle', ['after 10m without jobs', 'goes to sleep at once', 'Everything on it then pauses']],
    ['base', 'Turn off jobs on base', ['Nothing runs there now', 'Orca runs on this machine']]
  ]
  for (const [machine, label, expected] of answers) {
    const section = find('section', machine)
    const details = section.everything().filter(element => element.tag === 'details')
    details.slice(0, 1).concat(details.filter(element => element.children[0]?.textContent === 'Machine settings')).forEach(element => element.setAttribute('open', ''))
    labelled(label)?.onclick?.()
    for (const words of expected)
      assert.ok(strip().includes(words), `${label}: ${words}`)
    await pause(35)
    press('Cancel')
  }
  assert.ok(text().includes('Run jobs\non'))
  assert.ok(text().includes('Never sleeps'))
  assert.ok(text().includes('It can be put to sleep when no job runs on it.'))
})

test("offers account changes in an opened account, with Takt's own words", async () => {
  const { toggle, labelled, strip, confirm, acts, text } = await panel({ stored: new Map([['view', 'accounts']]) })
  toggle('home')
  labelled('Switch to this account: Codex · home')?.onclick?.()
  assert.ok(strip().includes('Switch to Codex · home?') && strip().includes('New launches only.'))
  await pause(35)
  confirm()
  await pause(5)
  assert.deepEqual(acts, [{ name: 'account', provider: 'codex', account: 'home', impact: 'New launches only.' }])
  toggle('work')
  assert.ok(text().includes('Automatic switching, Codex\noff'))
})

test('cancels an unfinished job from the history too', async () => {
  const { open, labelled, strip } = await panel({ stored: new Map([['view', 'history']]) })
  open('Lint')
  labelled('Cancel job: Lint')?.onclick?.()
  assert.ok(strip().includes('It leaves the queue and never runs.'))
})
