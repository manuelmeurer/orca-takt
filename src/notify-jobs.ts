// What notifications need of a fleet reading: every job in it, where the panel gets groups and cut lists.
import { amount, isFailure, isObject, label, objects, text } from './parse'

/** Of a name, as several must fit into a notification. */
const MAX_NAME = 60

export type WatchedJob = { id: string; name: string; project?: string }
export type FailedJob = WatchedJob & { isLost: boolean; endedAt?: number }
export type QueuedJob = WatchedJob & {
  createdAt?: number
  /** It ran before and was put back, so `createdAt` does not say how long it has waited. */
  wasRequeued: boolean
}
export type Jobs = { failed: FailedJob[]; queued: QueuedJob[]; running: string[] }

type Json = Record<string, unknown>

export function parseJobs(json: unknown): Jobs {
  const { rows, log } = isObject(json) ? json : {}
  const jobs = (value: unknown, kind: string) =>
    objects(value).flatMap(row => {
      const id = text(row.id)
      const details: Json = isObject(row.job) ? row.job : {}
      const project = label(details.project)
      return row.kind === kind && id ? [{ row, details, job: { id, name: text(row.title, MAX_NAME) ?? id, project } }] : []
    })
  return {
    // Takt's log also has events of machines, with the badge "failed".
    failed: jobs(log, 'recent')
      .filter(({ row }) => isFailure(row))
      .map(({ row, details, job }) => ({
        ...job,
        // Jobs that shared a run failed as one.
        id: text(details.shares) ?? job.id,
        isLost: row.badge === 'lost',
        endedAt: amount(details.ended) ?? amount(row.at)
      })),
    queued: jobs(rows, 'queue')
      // These wait for another job's run to end, not for a machine.
      .filter(({ details }) => !text(details.shares))
      .map(({ details, job }) => ({
        ...job,
        createdAt: amount(details.created) || undefined,
        wasRequeued: (amount(details.requeues) ?? 0) > 0
      })),
    running: jobs(rows, 'job').map(({ job }) => job.id)
  }
}
