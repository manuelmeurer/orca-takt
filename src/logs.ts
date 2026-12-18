import { errorMessage } from './error-message'
import type { LogAnswer } from './protocol'

export type Logs = {
  /** Null while it loads. Only the first call for a job asks the worker. */
  read(id: string): LogAnswer | null
  /** Forgets the logs that were not read since the last call: their rows are closed, hidden or gone. */
  forgetUnread(): void
}

type Options = { request: (id: string) => Promise<LogAnswer>; onChange: () => void }

/** The logs of the open rows, in memory only. */
export function createLogs({ request, onChange }: Options): Logs {
  const held = new Map<string, { answer: LogAnswer | null }>()
  const used = new Set<string>()

  async function load(id: string, entry: { answer: LogAnswer | null }): Promise<void> {
    try {
      entry.answer = await request(id)
    } catch (error) {
      entry.answer = { problem: { kind: 'worker', message: errorMessage(error) } }
    }
    if (held.get(id) === entry)
      onChange()
  }

  return {
    read(id) {
      used.add(id)
      const known = held.get(id)
      if (known)
        return known.answer
      const entry = { answer: null }
      held.set(id, entry)
      void load(id, entry)
      return null
    },
    forgetUnread() {
      for (const id of held.keys())
        if (!used.has(id))
          held.delete(id)
      used.clear()
    }
  }
}
