import { logEnd } from './log-text'
import { parseJobs, type Jobs } from './notify-jobs'
import { parseAccounts, parseFleet } from './parse'
import type { Accounts, Action, Fleet, LogAnswer, Outcome, Problem, ReadOptions, Snapshot } from './protocol'
import { run, runTail, type RunOptions, type RunResult } from './run'
import { MINUTE } from './time'

// Orca started from the Finder may not have Homebrew on its PATH.
const DEFAULTS: RunOptions = {
  programs: ['takt', '/opt/homebrew/bin/takt', '/usr/local/bin/takt'],
  // Above the 10 s Takt may spend asking providers for usage, which it saves only at the end, and
  // the 5 s it waits for each coordinator address.
  timeoutMs: 12_000,
  maxBytes: 4 * 1024 * 1024
}

/** Of a log: enough for its last lines, also when progress bars fill it. */
const MAX_LOG_BYTES = 512 * 1024
/** How takt says that it has no such job. */
const NOT_FOUND = 3
/** How takt says that it got no answer from its coordinator, which may have got the request. */
const UNREACHABLE = 4

/** How long each action may take, above Takt's own limits, so that it can say itself what went wrong. */
export const ACTION_MS: Record<Action['name'], number> = {
  // 3 minutes for the machine to answer, after up to 2 for a wake command of its owner's.
  wake: 6 * MINUTE,
  // Up to 2 minutes for a sleep command of its owner's.
  sleep: 3 * MINUTE,
  // 20 s for the machine to apply it.
  interactive: MINUTE,
  cancel: MINUTE,
  jobs: MINUTE,
  autoSleep: MINUTE,
  account: MINUTE,
  autoSwitch: MINUTE
}

/** Only for an action from a reading, whose names can't be taken for options. */
function command(action: Action): string[] {
  const set = (option: string, machine: string, on: boolean) => ['machine', 'set', machine, option, on ? 'on' : 'off']
  switch (action.name) {
    case 'cancel':
      return ['cancel', action.job]
    case 'wake':
    case 'sleep':
      return [action.name, action.machine]
    case 'jobs':
      return set('--jobs', action.machine, action.on)
    case 'autoSleep':
      return set('--auto-sleep', action.machine, action.on)
    case 'interactive':
      return set('--interactive', action.machine, action.on)
    case 'account':
      return ['accounts', 'use', action.provider, action.account]
    case 'autoSwitch':
      return ['accounts', 'auto', action.provider, action.on ? 'on' : 'off']
  }
}

/** `fresh`: not one that is already under way, which may have looked before something changed. */
type TaktReadOptions = ReadOptions & { fresh?: boolean }

export type Takt = {
  fleet(options?: TaktReadOptions): Promise<Snapshot<Fleet>>
  accounts(options?: TaktReadOptions): Promise<Snapshot<Accounts>>
  /** All jobs of the last good fleet reading, for notifications. */
  jobs(): Jobs | null
  /** Only of a finished job in the last fleet reading. `id` comes from the panel and may be anything. */
  log(id: unknown): Promise<LogAnswer>
  /** Changes something. `action` must come from a reading, never from the panel. */
  change(action: Action): Promise<Omit<Outcome, 'endedAt'>>
}

function problemOf({ error, stderr }: Pick<RunResult, 'error' | 'stderr'>): Problem | null {
  if (!error)
    return null
  // Checked first: Node also marks a process it stopped for its output as killed.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return { kind: 'too-large' }
  if (error.killed)
    return { kind: 'timeout' }
  const lines = (stderr.trim() || error.message).split('\n')
  // Notes, such as one on versions that differ, come before the error.
  const line = lines.filter(text => text.startsWith('takt: ')).at(-1) ?? lines[0] ?? ''
  const message = line.replace(/^takt: /, '').slice(0, 300)
  if (/coordinator.*(unavailable|unreachable)/i.test(message))
    return { kind: 'unreachable', message }
  return { kind: 'failed', message }
}

export function createTakt(overrides: Partial<RunOptions> = {}): Takt {
  const options = { ...DEFAULTS, ...overrides }

  function reader<Data>(view: 'fleet' | 'accounts', parse: (json: unknown) => Data | null) {
    let snapshot: Snapshot<Data> = { data: null, fetchedAt: null, problem: null }
    let pending: Promise<Snapshot<Data>> | null = null

    const fail = (problem: Problem) => ({ ...snapshot, problem })

    async function fetch(): Promise<Snapshot<Data>> {
      const result = await run(['panel', '--json', view], options)
      if (!result)
        return fail({ kind: 'missing' })
      const problem = problemOf(result)
      if (problem)
        return fail(problem)
      try {
        const data = parse(JSON.parse(result.stdout))
        if (data)
          return { data, fetchedAt: Date.now(), problem: null }
      } catch {
        // Not JSON: reported below.
      }
      return fail({ kind: 'invalid' })
    }

    // Callers share a pending read. The views don't wait for each other: accounts can take seconds.
    return async ({ cached, fresh }: TaktReadOptions = {}) => {
      if (cached)
        return snapshot
      if (fresh)
        await pending
      pending ??= (async () => {
        try {
          snapshot = await fetch()
          return snapshot
        } finally {
          pending = null
        }
      })()
      return pending
    }
  }

  let jobs: Jobs | null = null
  const fleet = reader('fleet', json => {
    const data = parseFleet(json)
    if (data)
      jobs = parseJobs(json)
    return data
  })

  async function log(id: unknown): Promise<LogAnswer> {
    const { data, problem: unread } = await fleet({ cached: true })
    // Just after the worker started: the panel may still list jobs from before.
    if (!data)
      return { problem: unread ?? { kind: 'timeout', message: 'Its jobs have not been read yet.' } }
    // A long history may be cut before it reaches a failure that is still listed.
    const ended = [...data.history.filter(({ kind }) => kind === 'ended'), ...data.failures]
    const job = ended.find(entry => entry.id !== undefined && entry.id === id)
    if (!job?.id)
      return { problem: { kind: 'gone' } }
    const result = await runTail(['logs', job.id], { ...options, maxBytes: MAX_LOG_BYTES })
    if (!result)
      return { problem: { kind: 'missing' } }
    if (result.error?.code === NOT_FOUND)
      return { problem: { kind: 'gone' } }
    const problem = problemOf(result)
    return problem ? { problem } : logEnd(result.bytes, result.isCut)
  }

  async function change(action: Action): Promise<Omit<Outcome, 'endedAt'>> {
    const result = await run(command(action), { ...options, timeoutMs: overrides.timeoutMs ?? ACTION_MS[action.name] })
    if (!result)
      return { kind: 'refused', message: 'The takt command was not found.' }
    const { error, stderr } = result
    if (!error)
      return { kind: 'done' }
    // Only a program that ended by itself says that it did not work.
    const isRefusal = typeof error.code === 'number' && error.code !== UNREACHABLE
    return { kind: isRefusal ? 'refused' : 'unknown', message: stderr.trim() ? problemOf(result)?.message : undefined }
  }

  return { fleet, change, jobs: () => jobs, accounts: reader('accounts', parseAccounts), log }
}
