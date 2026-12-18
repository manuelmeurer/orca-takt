// Each watch is told of every good reading and answers with what is new in it. All times are in ms.
import { limitsOf, NEARLY_USED_UP, type Limit } from './limits'
import type { FailedJob, Jobs, QueuedJob } from './notify-jobs'
import type { Accounts } from './protocol'

const MINUTE = 60_000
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
  let since: number | undefined
  return {
    /** Takes what the next reading has as known. */
    restart(): void {
      since = undefined
    },
    update({ failed }: Jobs, now: number): FailedJob[] {
      const isFirst = since === undefined
      const start = (since ??= now)
      return failed.filter(({ id, endedAt = now }) => {
        // A failure from before may be missing in the first reading and listed later.
        const isNew = !isFirst && !known.has(id) && endedAt >= start - CLOCK_SKEW
        known.set(id, true)
        return isNew
      })
    }
  }
}

export type WaitingJob = QueuedJob & { waited: number }

export function createQueueWatch() {
  const told = createMemory<true>()
  /** Since when the jobs of the last reading wait. */
  let since = new Map<string, number>()
  /** These waited too long already when the watch started. */
  let ignored = new Set<string>()
  let isFirst = true
  let readAt: number | undefined
  let steadyFrom = -Infinity
  return {
    restart(): void {
      isFirst = true
    },
    /** `limit` is null while nobody wants to know. */
    update({ queued, running }: Jobs, now: number, limit: number | null): WaitingJob[] {
      if (readAt !== undefined && (now < readAt || now - readAt > GAP))
        steadyFrom = now + CATCH_UP
      readAt = now
      // A job that goes back to the queue waits from then on.
      const last = since
      since = new Map(running.map(id => [id, now]))
      for (const { id, createdAt, wasRequeued } of queued)
        since.set(id, last.get(id) ?? (wasRequeued ? now : (createdAt ?? now)))
      if (limit === null)
        return []
      const late = queued
        .map(job => ({ ...job, waited: now - (since.get(job.id) ?? now) }))
        .filter(({ waited }) => waited > limit)
      if (isFirst) {
        isFirst = false
        ignored = new Set(late.map(({ id }) => id))
        return []
      }
      if (now < steadyFrom)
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
    /** Only what it saw below the threshold, or before a reset, can be new. */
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
        const isHigh = used >= NEARLY_USED_UP
        const resetsAt = resetsIn === undefined ? undefined : now + resetsIn
        // Both must change: the date also does by a minute, and the time left after a sleep during the reading.
        const wasReset =
          last?.resetsAt !== undefined &&
          resetsAt !== undefined &&
          last.reset !== reset &&
          resetsAt - last.resetsAt > RESET_MOVED
        seen.set(id, { isHigh, reset, resetsAt })
        return isHigh && last && (!last.isHigh || wasReset) ? [limit] : []
      })
    }
  }
}
