// The panel <-> worker contract: src/panel.ts and src/worker.ts both read it.

export type Meter = {
  name: string
  /** Percent, 0-100; null when Takt gave no number. */
  used: number | null
  hint?: string
  tooltip?: string
  markers: { name: string; used: number }[]
}

type Entry = {
  /** Unique within its list. */
  key: string
  title: string
  subtitle?: string
  detail?: string
  hint?: string
  badge?: string
  warning?: string
}

export type Stat = {
  name: string
  value: string
  hint?: string
  /** Latest last. Two series, such as user and system time, or read and written bytes. */
  samples?: { first: number[]; second: number[] }
}

/** In MB. */
export type Gpu = { name?: string; used: number; total: number; held: number }

export type Machine = Entry & {
  os?: string
  cores?: number
  /** MB */
  memory?: number
  /** By all running jobs, also those cut from the list. */
  reserved: { cores: number; memory: number }
  /** Kept free for the person using the machine. */
  kept: { cores: number; memory: number }
  meters: Meter[]
  gpus: Gpu[]
  stats: Stat[]
  facts: string[]
}

export type Job = Entry & {
  machine?: string
  priority?: string
  project?: string
  cores?: number
  /** MB */
  memory?: number
  waitShort?: string
  /** When it ended, ms since the epoch. */
  at?: number
  facts: string[]
}

export type Fleet = {
  summary?: string
  wait?: string
  /** Takt's own hint for an empty list. */
  empty?: string
  /** Before long lists are cut. */
  totals: { machines: number; running: number; queued: number }
  machines: Machine[]
  running: Job[]
  queued: Job[]
  failures: Job[]
}

export type Account = Entry & { provider?: string; meters: Meter[] }

export type Accounts = {
  summary?: string
  /** Takt's own hint for an empty list. */
  empty?: string
  /** Before a long list is cut. */
  total: number
  accounts: Account[]
}

export type Problem = {
  kind: 'missing' | 'unreachable' | 'timeout' | 'too-large' | 'invalid' | 'failed' | 'worker'
  message?: string
}

/** With a `problem`, `data` is the last good answer, from `fetchedAt`. */
export type Snapshot<Data> = {
  data: Data | null
  fetchedAt: number | null
  problem: Problem | null
}

/** `cached` answers at once with the last reading, which may be empty, without asking Takt. */
export type ReadOptions = { cached?: boolean }

declare module 'orca' {
  interface PluginRequests {
    fleet: { input: ReadOptions | undefined; output: Snapshot<Fleet> }
    accounts: { input: ReadOptions | undefined; output: Snapshot<Accounts> }
  }
}
