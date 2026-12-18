import { logEnd } from './log-text'
import { parseJobs, type Jobs } from './notify-jobs'
import { parseAccounts, parseFleet } from './parse'
import type { Accounts, Fleet, LogAnswer, Problem, ReadOptions, Snapshot } from './protocol'
import { run, runTail, type RunOptions, type RunResult } from './run'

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

export type Takt = {
  fleet(options?: ReadOptions): Promise<Snapshot<Fleet>>
  accounts(options?: ReadOptions): Promise<Snapshot<Accounts>>
  /** All jobs of the last good fleet reading, for notifications. */
  jobs(): Jobs | null
  /** Only of a finished job in the last fleet reading. `id` comes from the panel and may be anything. */
  log(id: unknown): Promise<LogAnswer>
}

function problemOf({ error, stderr }: Pick<RunResult, 'error' | 'stderr'>): Problem | null {
  if (!error)
    return null
  // Checked first: Node also marks a process it stopped for its output as killed.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return { kind: 'too-large' }
  if (error.killed)
    return { kind: 'timeout' }
  const line = (stderr.trim() || error.message).split('\n')[0] ?? ''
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
    return async ({ cached }: ReadOptions = {}) => {
      if (cached)
        return snapshot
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

  return { fleet, jobs: () => jobs, accounts: reader('accounts', parseAccounts), log }
}
