import { isSame, offersIn, viewOf } from './offers'
import type { Accounts, Action, ActionState, Fleet, Offer, Outcome, Snapshot } from './protocol'
import type { Takt } from './takt'

type Options = {
  takt: Pick<Takt, 'fleet' | 'accounts' | 'change'>
  /** Read anew, and pass the reading on to the status bar and notifications. */
  readFleet: () => Promise<Snapshot<Fleet>>
  readAccounts: () => Promise<Snapshot<Accounts>>
}

export type Actions = ReturnType<typeof createActions>

/** Runs one action at a time, also after the panel that started it closed. */
export function createActions({ takt, readFleet, readAccounts }: Options) {
  let current: ActionState | null = null
  let lastId = 0

  const end = (kind: Outcome['kind'], message?: string): Outcome =>
    message === undefined ? { kind, endedAt: Date.now() } : { kind, message, endedAt: Date.now() }

  /** Takes the action from the reading: `input` comes from the panel and may be anything. */
  const offered = (data: Fleet | Accounts | null, input: unknown): Offer | undefined =>
    offersIn(data).find(({ action }) => isSame(action, input))

  /** Takt also says that it cancelled a job that had just ended. */
  async function stateAfterCancel(job: string): Promise<Outcome> {
    const { data, problem } = await readFleet()
    const entry = problem ? undefined : data?.history.find(({ id, kind }) => id === job && kind === 'ended')
    return entry && entry.badge !== 'cancelled' ? end('ended', entry.badge) : end('done')
  }

  async function run(action: Action): Promise<Outcome> {
    const read = viewOf(action) === 'fleet' ? readFleet : readAccounts
    const { data, problem } = await read()
    if (problem)
      return end('unread', problem.message)
    const offer = offered(data, action)
    if (!offer)
      return end('changed')
    const { kind, message } = await takt.change(offer.action)
    if (kind === 'done' && offer.action.name === 'cancel')
      return stateAfterCancel(offer.action.job)
    void read()
    return end(kind, message)
  }

  return {
    async start(input: unknown): Promise<ActionState | Outcome> {
      const readings = await Promise.all([takt.fleet({ cached: true }), takt.accounts({ cached: true })])
      const offer = readings.map(({ data }) => offered(data, input)).find(Boolean)
      if (!offer)
        return end('changed')
      if (current && !current.outcome)
        return end('busy')
      // Later than any before, also those of a worker that ran before this one.
      lastId = Math.max(lastId + 1, Date.now())
      const state: ActionState = { ...offer, id: lastId, startedAt: Date.now() }
      current = state
      void run(offer.action)
        .catch(() => end('unknown'))
        .then(outcome => {
          state.outcome = outcome
        })
      return { ...state }
    },

    state(seen?: unknown): ActionState | null {
      if (current?.outcome && current.id === seen)
        current = null
      return current && { ...current }
    }
  }
}
