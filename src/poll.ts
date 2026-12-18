import { errorMessage } from './error-message'
import { oldData } from './format'
import type { Snapshot } from './protocol'

/** Data is marked as old once it has missed this many refreshes... */
const MISSED_REFRESHES = 3

type PollOptions<Data> = {
  everyMs: number
  /** While the page reports itself as hidden. macOS can leave it so after sleep, with the panel in view. */
  hiddenMs: number
  /** ...and the read replacing it has taken this long, so that a quick one never flashes the mark. */
  graceMs: number
  request: (cached: boolean) => Promise<Snapshot<Data>>
  /** Whether the view is the selected one. */
  isSelected: () => boolean
  isHidden: () => boolean
  onChange: () => void
}

export type Poll<Data> = {
  readonly snapshot: Snapshot<Data>
  readonly old: boolean
  /** Shows the worker's last answer until the first new one. */
  prime(): Promise<void>
  tick(): Promise<void>
  /** Reads again as soon as the view is selected, after a request that is under way. */
  refresh(): void
}

/** Refreshes a view while the person can see it, one request at a time. */
export function createPoll<Data>(options: PollOptions<Data>): Poll<Data> {
  const { everyMs, hiddenMs, graceMs, request, isSelected, isHidden, onChange } = options
  let snapshot: Snapshot<Data> = { data: null, fetchedAt: null, problem: null }
  let old = false
  let pending = false
  let isDue = false
  /** By performance.now(), as the clock may be set back. */
  let startedAt = -Infinity
  let drawnAge = ''

  /** Redraws when the mark or the age it names changes. */
  function setOld(next: boolean): void {
    const { problem, fetchedAt } = snapshot
    const age = fetchedAt !== null && (next || problem) ? oldData(fetchedAt) : ''
    if (next === old && age === drawnAge)
      return
    old = next
    drawnAge = age
    onChange()
  }

  async function prime(): Promise<void> {
    try {
      const last = await request(true)
      if (snapshot.data || snapshot.problem || !(last.data || last.problem))
        return
      snapshot = last
      onChange()
    } catch {
      // The first tick reports a worker that does not answer.
    }
  }

  async function tick(): Promise<void> {
    if (!isSelected())
      return
    const now = performance.now()
    const intervalMs = isHidden() ? Math.max(everyMs, hiddenMs) : everyMs
    const ageMs = snapshot.fetchedAt === null ? 0 : Date.now() - snapshot.fetchedAt
    // A reading from the future means that the clock was set back since.
    const outdated = ageMs < 0 || ageMs > intervalMs * MISSED_REFRESHES
    if (pending) {
      setOld(outdated && now - startedAt > graceMs)
      return
    }
    setOld(false)
    if (!isDue && now - startedAt < intervalMs)
      return
    isDue = false
    pending = true
    startedAt = now
    try {
      snapshot = await request(false)
    } catch (error) {
      snapshot = { ...snapshot, problem: { kind: 'worker', message: errorMessage(error) } }
    }
    pending = false
    old = false
    onChange()
  }

  return {
    get snapshot() {
      return snapshot
    },
    get old() {
      return old
    },
    prime,
    tick,
    refresh() {
      isDue = true
      void tick()
    }
  }
}
