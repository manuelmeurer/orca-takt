import type { OrcaWorkerApi } from 'orca/worker'
import { errorMessage } from './error-message'
import { duration, join, percent } from './format'
import type { Jobs } from './notify-jobs'
import { createFailureWatch, createLimitWatch, createQueueWatch } from './notify-watch'
import type { Accounts, Snapshot } from './protocol'
import { MINUTE } from './time'

/** Reading accounts can start programs and switch accounts, so it is done rarely. */
const ACCOUNTS_MS = 10 * MINUTE
/** What happens sooner after a notification is gathered for the next one. */
const PAUSE_MS = MINUTE
const MAX_LINES = 4
/** Of a line, so that all fit into the 1,000 characters Orca allows. */
const MAX_LINE = 160
const DEFAULT_WAIT_MINUTES = 10
const MAX_WAIT_MINUTES = 1_440

type Settings = { failures: boolean; waits: boolean; waitMinutes: number; limits: boolean }

// The manifest's `contributes.settings` has the same keys, default and bounds.
function parseSettings(values: Record<string, unknown>): Settings {
  const minutes = values.waitMinutes
  const isValid = typeof minutes === 'number' && minutes >= 1 && minutes <= MAX_WAIT_MINUTES
  return {
    failures: values.notifyFailures === true,
    waits: values.notifyWaits === true,
    waitMinutes: isValid ? minutes : DEFAULT_WAIT_MINUTES,
    limits: values.notifyLimits === true
  }
}

type Kind = 'failed' | 'lost' | 'waiting' | 'limit'
type Item = { kind: Kind; line: string }

const COUNTS: Record<Kind, (count: number) => string> = {
  failed: count => (count === 1 ? '1 job failed' : `${count} jobs failed`),
  lost: count => (count === 1 ? '1 job was lost' : `${count} jobs were lost`),
  waiting: count => (count === 1 ? '1 job is waiting long' : `${count} jobs are waiting long`),
  limit: count => (count === 1 ? '1 limit is nearly used up' : `${count} limits are nearly used up`)
}

function notification(items: Item[]): { title: string; body: string } {
  const kinds = Object.keys(COUNTS) as Kind[]
  const counts = kinds.map(kind => {
    const count = items.filter(item => item.kind === kind).length
    return count > 0 && COUNTS[kind](count)
  })
  const lines = items.slice(0, MAX_LINES).map(({ line }) => line.slice(0, MAX_LINE))
  if (items.length > MAX_LINES)
    lines.push(`and ${items.length - MAX_LINES} more`)
  return { title: join(...counts), body: lines.join('\n') }
}

type Options = {
  /** Reads now; the worker passes each reading to `fleet` or `accounts`. */
  readFleet: () => void
  readAccounts: () => void
  now?: () => number
  /** Goes on during sleep, and when the clock is set. */
  steady?: () => number
  accountsMs?: number
}

export type Notifier = ReturnType<typeof createNotifier>

export function createNotifier(orca: OrcaWorkerApi, options: Options) {
  const { readFleet, readAccounts, now = Date.now, steady = () => performance.now(), accountsMs = ACCOUNTS_MS } = options
  const failureWatch = createFailureWatch()
  const queueWatch = createQueueWatch()
  const limitWatch = createLimitWatch()
  let settings = parseSettings({})
  let isLoaded = false
  let loads = 0
  let isStopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting: Item[] = []
  let sentAt = -Infinity
  let lastRefusal = ''
  let lastLoadError = ''

  async function load(): Promise<void> {
    const turn = ++loads
    try {
      const next = parseSettings(await orca.settings.get())
      if (isStopped || turn !== loads)
        return
      isLoaded = true
      lastLoadError = ''
      apply(next)
    } catch (error) {
      if (isStopped || turn !== loads)
        return
      // The next fleet reading tries again.
      isLoaded = false
      const message = errorMessage(error)
      if (message !== lastLoadError)
        orca.log(`Could not read the settings: ${message}`)
      lastLoadError = message
    }
  }

  function apply(next: Settings): void {
    const last = settings
    settings = next
    const isNewFailures = next.failures && !last.failures
    const isNewWaits = next.waits && !(last.waits && last.waitMinutes === next.waitMinutes)
    if (isNewFailures)
      failureWatch.restart()
    if (isNewWaits)
      queueWatch.restart()
    if (isNewFailures || isNewWaits)
      readFleet()
    const wanted: Record<Kind, boolean> = {
      failed: next.failures,
      lost: next.failures,
      waiting: next.waits,
      limit: next.limits
    }
    waiting = waiting.filter(({ kind }) => wanted[kind])
    if (!next.limits)
      clearTimeout(timer)
    else if (!last.limits) {
      limitWatch.restart()
      schedule()
      readAccounts()
    }
  }

  function schedule(): void {
    clearTimeout(timer)
    timer = setTimeout(() => {
      // Set again first, as a reading that fails must not be the last.
      schedule()
      readAccounts()
    }, accountsMs)
  }

  async function send(): Promise<void> {
    if (isStopped || waiting.length === 0 || steady() - sentAt < PAUSE_MS)
      return
    const items = waiting
    waiting = []
    sentAt = steady()
    let refusal = ''
    try {
      const { delivered } = await orca.host.call('notifications.show', notification(items))
      if (!delivered)
        refusal = 'not delivered'
    } catch (error) {
      // Its message may quote the notification, which names jobs.
      refusal = String((error as { code?: unknown } | null)?.code ?? 'unknown error')
    }
    if (refusal && refusal !== lastRefusal)
      orca.log(`Orca did not show a notification: ${refusal}`)
    lastRefusal = refusal
  }

  const subscription = orca.settings.onDidChange(() => void load())
  void load()

  return {
    async fleet({ problem, fetchedAt }: Snapshot<unknown>, jobs: Jobs | null): Promise<void> {
      if (!isLoaded)
        void load()
      // With a problem, the data is an old reading.
      if (!problem && jobs) {
        const readAt = fetchedAt ?? now()
        const limit = settings.waits ? settings.waitMinutes * MINUTE : null
        if (settings.failures)
          for (const { name, project, isLost } of failureWatch.update(jobs, readAt))
            waiting.push({
              kind: isLost ? 'lost' : 'failed',
              line: `${isLost ? 'Lost' : 'Failed'}: ${join(name, project)}`
            })
        for (const { name, project, waited } of queueWatch.update(jobs, readAt, steady(), limit))
          waiting.push({ kind: 'waiting', line: `Waiting ${duration(waited)}: ${join(name, project)}` })
      }
      await send()
    },
    async accounts({ data, problem, fetchedAt }: Snapshot<Accounts>): Promise<void> {
      if (!settings.limits || isStopped)
        return
      // An open panel's readings replace the background ones.
      schedule()
      if (!problem && data)
        for (const { account, name, model, used } of limitWatch.update(data, fetchedAt ?? now()))
          waiting.push({ kind: 'limit', line: `${account}: ${join(name, model)} ${percent(used ?? 0)}` })
      await send()
    },
    stop(): void {
      isStopped = true
      clearTimeout(timer)
      subscription.dispose()
    }
  }
}
