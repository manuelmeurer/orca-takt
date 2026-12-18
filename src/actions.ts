import { isSame, offersIn, viewOf } from './offers'
import type { Accounts, Action, ActionState, Fleet, Offer, Outcome, Snapshot } from './protocol'
import type { Takt } from './takt'

type Options = {
  takt: Pick<Takt, 'fleet' | 'accounts' | 'change'>
  /** Read anew, and pass the reading on to the status bar and notifications. */
  readFleet: () => Promise<Snapshot<Fleet>>
  readAccounts: () => Promise<Snapshot<Accounts>>
}

/** Another panel may still ask how one of these ended. */
const MAX_KEPT = 5

/** Runs one action at a time, also after the panel that started it closed. */
export function createActions({ takt, readFleet, readAccounts }: Options) {
  const states: ActionState[] = []
  let seenId: unknown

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
      const ofAccounts = typeof input === 'object' && input !== null && viewOf(input as Action) === 'accounts'
      const cached = await (ofAccounts ? takt.accounts({ cached: true }) : takt.fleet({ cached: true }))
      // A worker that was just started has read nothing yet, while the panel still shows its offers.
      const { data, problem } = cached.data ? cached : await (ofAccounts ? readAccounts() : readFleet())
      if (!data && problem)
        return end('unread', problem.message)
      const offer = offered(data, input)
      if (!offer)
        return end('changed')
      const last = states.at(-1)
      if (last && !last.outcome)
        return end('busy')
      // Later than any before, also those of a worker that ran before this one.
      const id = Math.max((last?.id ?? 0) + 1, Date.now())
      const state: ActionState = { ...offer, id, startedAt: Date.now() }
      states.push(state)
      states.splice(0, states.length - MAX_KEPT)
      void run(offer.action)
        .catch(() => end('unknown'))
        .then(outcome => {
          state.outcome = outcome
        })
      return { ...state }
    },

    state({ id, seen }: { id?: unknown; seen?: unknown } = {}): ActionState | null {
      seenId = seen ?? seenId
      const state = id === undefined ? states.at(-1) : states.find(state => state.id === id)
      const isOld = id === undefined && state?.outcome !== undefined && state.id === seenId
      return state && !isOld ? { ...state } : null
    }
  }
}
