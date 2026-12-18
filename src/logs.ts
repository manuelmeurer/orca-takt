import type { LogAnswer } from './protocol'

export type Logs = {
  /** Null while it loads. Only the first call for a job asks the worker. */
  read(id: string): LogAnswer | null
  /** After a failed read or an empty log, which may have come too early, the next `read` tries again. */
  retry(id: string): void
  /** Forgets the logs of all other jobs. */
  keep(ids: (string | undefined)[]): void
}

type Options = { request: (id: string) => Promise<LogAnswer>; onChange: () => void }

/** The logs of the rows that were opened, in memory only. */
export function createLogs({ request, onChange }: Options): Logs {
  const held = new Map<string, { answer: LogAnswer | null }>()

  async function load(id: string, entry: { answer: LogAnswer | null }): Promise<void> {
    try {
      entry.answer = await request(id)
    } catch (error) {
      entry.answer = { problem: { kind: 'worker', message: error instanceof Error ? error.message : undefined } }
    }
    if (held.get(id) === entry)
      onChange()
  }

  return {
    read(id) {
      const known = held.get(id)
      if (known)
        return known.answer
      const entry = { answer: null }
      held.set(id, entry)
      void load(id, entry)
      return null
    },
    retry(id) {
      const answer = held.get(id)?.answer
      if (answer && (answer.problem || !answer.text))
        held.delete(id)
    },
    keep(ids) {
      for (const id of held.keys())
        if (!ids.includes(id))
          held.delete(id)
    }
  }
}
