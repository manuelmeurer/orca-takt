// Runs the panel on the stand-in page, with a stand-in worker. Used by the tests.
import { afterEach, assert } from 'orca/testing'
import { demoAccounts, demoFleet } from './demo-data'
import { StubDocument, type StubElement } from './dom-stub'
import { start } from './panel'
import { parseAccounts, parseFleet } from './parse'
import type { Accounts, Action, ActionState, Fleet, FocusedProject, LogAnswer, Outcome, ReadOptions, Snapshot } from './protocol'

export const fleet: Snapshot<Fleet> = { data: parseFleet(demoFleet), fetchedAt: 1, problem: null }
export const accounts: Snapshot<Accounts> = { data: parseAccounts(demoAccounts), fetchedAt: 1, problem: null }
export const nothing = { data: null, fetchedAt: null, problem: null }

// A twentieth of the real ones.
const TIMES = { fleetMs: 100, accountsMs: 500, hiddenMs: 300, tickMs: 10, graceMs: 40, noticeMs: 60, armMs: 30, questionMs: 400, pollMs: 20, giveUpMs: 250, doneMs: 100 }

let stop: (() => void) | undefined

export const realNow = Date.now

// A failed test leaves its panel polling, which would keep the test run alive.
afterEach(() => {
  stop?.()
  Date.now = realNow
})

export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

type Answers = { fleet?: Snapshot<Fleet>; accounts?: Snapshot<Accounts>; cached?: Snapshot<Fleet>; action?: ActionState }

export async function show(answers: Answers = {}, { stored = new Map<string, string>(), hidden = false } = {}) {
  const state = {
    fleet,
    accounts,
    cached: nothing as Snapshot<Fleet>,
    /** What the worker says about its action. */
    action: null as ActionState | null,
    ...answers,
    broken: false,
    log: async (id: string): Promise<LogAnswer> => ({ text: `log of ${id}`, isCut: false }),
    delay: async () => {},
    act: async (action: Action): Promise<ActionState | Outcome> => {
      state.action = { id: 7, action, target: 'from the worker', startedAt: Date.now() }
      return state.action
    }
  }
  const acts: Action[] = []
  const seen: number[] = []
  const focus = { project: null as FocusedProject | null, change: () => {} }
  const requests: string[] = []
  const page = new StubDocument()
  page.hidden = hidden
  type Name = 'fleet' | 'accounts' | 'log' | 'project' | 'act' | 'action'
  const request = async (name: Name, input?: ReadOptions & { id?: string; seen?: number }) => {
    if (name === 'act') {
      acts.push(input as unknown as Action)
      return state.act(input as unknown as Action)
    }
    if (name === 'action') {
      if (state.broken)
        throw new Error('worker stopped')
      if (input?.seen !== undefined)
        seen.push(input.seen)
      return state.action
    }
    const { cached, id } = input ?? {}
    if (name === 'project') {
      requests.push(name)
      return focus.project
    }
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
    orca: {
      plugin: { request },
      on: (event: string, handler: () => void) => {
        assert.equal(event, 'workspace.changed')
        focus.change = handler
        return { dispose: () => {} }
      }
    }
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
  /** Moves the focus in Orca to a workspace of this project. */
  const focusOn = async (...names: string[]) => {
    focus.project = names.length > 0 ? { names } : null
    focus.change()
    await pause(5)
  }
  const pressKey = (key: string) => page.emit('keydown', { key, preventDefault: () => {} })
  const focused = () => page.activeElement.id
  return { page, state, acts, seen, pressKey, focused, stored, focusOn, elements, text, find, toggle, open, labels, count, change }
}
