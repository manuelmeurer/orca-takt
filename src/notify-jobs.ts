// What notifications need of a fleet reading: every job in it, where the panel gets groups and cut lists.
import { amount, isFailure, isObject, label, objects, text } from './parse'

/** Of a name, as several must fit into a notification. */
const MAX_NAME = 60

export type WatchedJob = { id: string; name: string; project?: string }
export type FailedJob = WatchedJob & { isLost: boolean; endedAt?: number }
export type QueuedJob = WatchedJob & {
  createdAt?: number
  /** How often it ran and was put back. After that, `createdAt` does not say how long it has waited. */
  requeues: number
}
export type Jobs = {
  failed: FailedJob[]
  queued: QueuedJob[]
  /** Those that run, or share another job's run. */
  notWaiting: { id: string; requeues: number }[]
}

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
  const requeues = (details: Json) => amount(details.requeues) ?? 0
  const queue = jobs(rows, 'queue')
  // These wait for another job's run to end, not for a machine.
  const isSharing = ({ details }: { details: Json }) => text(details.shares) !== undefined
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
    queued: queue
      .filter(row => !isSharing(row))
      .map(({ details, job }) => ({
        ...job,
        createdAt: amount(details.created) || undefined,
        requeues: requeues(details)
      })),
    notWaiting: [...jobs(rows, 'job'), ...queue.filter(isSharing)].map(({ details, job }) => ({
      id: job.id,
      requeues: requeues(details)
    }))
  }
}
