// Each watch is told of every good reading and answers with what is new in it. All times are in ms.
// What the first reading has, also the first after `restart`, is never new.
import { limitsOf, NEARLY_USED_UP, NO_LONGER_NEARLY, type Limit } from './limits'
import type { FailedJob, Jobs, QueuedJob } from './notify-jobs'
import type { Accounts } from './protocol'
import { MINUTE } from './time'

/** Far more than Takt lists. */
const MAX_REMEMBERED = 1_000
/** How far the clock of Takt's coordinator may be behind. */
const CLOCK_SKEW = 5 * MINUTE
/** Without a reading for this long, the machine slept or Takt was away... */
const GAP = 1.5 * MINUTE
/** ...and then gets this long to start what it could not start meanwhile. */
const CATCH_UP = MINUTE
/** A reset that moved by less is the same one: Takt rounds the time left to hours. */
const RESET_MOVED = 120 * MINUTE

/** Forgets what it has not been told of for the longest. */
function createMemory<Value>() {
  const values = new Map<string, Value>()
  return {
    get: (id: string) => values.get(id),
    has: (id: string) => values.has(id),
    set(id: string, value: Value): void {
      values.delete(id)
      values.set(id, value)
      for (const oldest of values.keys()) {
        if (values.size <= MAX_REMEMBERED)
          break
        values.delete(oldest)
      }
    },
    clear: () => values.clear()
  }
}

export function createFailureWatch() {
  const known = createMemory<true>()
  let isFirst = true
  let start = 0
  return {
    restart(): void {
      isFirst = true
    },
    update({ failed }: Jobs, now: number): FailedJob[] {
      const wasFirst = isFirst
      isFirst = false
      // The clock may be set back later.
      start = wasFirst ? now : Math.min(start, now)
      return failed.filter(({ id, endedAt = now }) => {
        // A failure from before may be missing in the first reading and listed later.
        const isNew = !wasFirst && !known.has(id) && endedAt >= start - CLOCK_SKEW
        known.set(id, true)
        return isNew
      })
    }
  }
}

export type WaitingJob = QueuedJob & { waited: number }

/** Counts by `steady`, the time on a clock that nobody sets, also for `createdAt`, which is by the other one. */
export function createQueueWatch() {
  const told = createMemory<true>()
  /** Since when the jobs of the last reading wait. */
  let last = new Map<string, { since: number; requeues: number }>()
  /** These have waited too long since the first reading. */
  let ignored = new Set<string>()
  let isFirst = true
  let readAt: number | undefined
  let steadyFrom = -Infinity
  return {
    restart(): void {
      isFirst = true
    },
    /** `limit` is null while nobody wants to know. */
    update({ queued, notWaiting }: Jobs, now: number, steady: number, limit: number | null): WaitingJob[] {
      if (readAt !== undefined && steady - readAt > GAP)
        steadyFrom = steady + CATCH_UP
      readAt = steady
      const next: typeof last = new Map(notWaiting.map(({ id, requeues }) => [id, { since: steady, requeues }]))
      const waiting = queued.map(job => {
        const { id, createdAt = now, requeues } = job
        const before = last.get(id)
        // It may have run and gone back between two readings.
        const isBack = requeues > (before?.requeues ?? 0)
        const since = isBack ? steady : (before?.since ?? steady - Math.max(0, now - createdAt))
        next.set(id, { since, requeues })
        return { ...job, waited: steady - since }
      })
      last = next
      if (limit === null)
        return []
      const late = waiting.filter(({ waited }) => waited > limit)
      const wasFirst = isFirst
      isFirst = false
      // One that ran since and waits too long again is new.
      ignored = new Set(late.flatMap(({ id }) => (wasFirst || ignored.has(id) ? id : [])))
      if (steady < steadyFrom)
        return []
      const fresh = late.filter(({ id }) => !told.has(id) && !ignored.has(id))
      for (const { id } of late)
        if (!ignored.has(id))
          told.set(id, true)
      return fresh
    }
  }
}

export type HighLimit = Limit & { account: string }

export function createLimitWatch() {
  const seen = createMemory<{ isHigh: boolean; reset?: string; resetsAt?: number }>()
  return {
    restart: seen.clear,
    /** Each limit has its own first reading, as Takt can't always read all accounts. */
    update({ accounts }: Accounts, now: number): HighLimit[] {
      const limits = new Map<string, HighLimit>()
      for (const { key, title, subtitle, meters } of accounts)
        for (const limit of meters.flatMap(limitsOf)) {
          const id = JSON.stringify([key, limit.name, limit.model])
          const account = subtitle ? `${title} · ${subtitle}` : title
          // Two of one name can't be told apart, so the higher one counts.
          if ((limits.get(id)?.used ?? -1) <= (limit.used ?? -1))
            limits.set(id, { ...limit, account })
        }
      return [...limits].flatMap(([id, limit]) => {
        const { used, reset, resetsIn, isDue } = limit
        if (used === null || isDue)
          return []
        const last = seen.get(id)
        const resetsAt = resetsIn === undefined ? undefined : now + resetsIn
        // Both must change: the date also does by a minute, and the time left after a sleep during the reading.
        const wasReset =
          last?.resetsAt !== undefined &&
          resetsAt !== undefined &&
          last.reset !== reset &&
          resetsAt - last.resetsAt > RESET_MOVED
        const wasHigh = last?.isHigh === true && !wasReset
        const isHigh = used >= (wasHigh ? NO_LONGER_NEARLY : NEARLY_USED_UP)
        seen.set(id, { isHigh, reset, resetsAt })
        return last && isHigh && !wasHigh ? [limit] : []
      })
    }
  }
}
