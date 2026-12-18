// Takes from Takt's JSON only what the panel shows. Every field may be missing or of another type.
import type { Account, Accounts, Failure, Fleet, Gpu, Job, Machine, Meter, Stat } from './protocol'

type Json = Record<string, unknown>

// Orca refuses answers above 1 MiB or 10,000 objects.
const MAX_JOBS = 50
const MAX_MACHINES = 20
const MAX_ACCOUNTS = 20
const MAX_PARTS = 6
const MAX_MARKERS = 4
const MAX_SAMPLES = 20
const MAX_FAILURES = 5
const MAX_EARLIER = 4
const MAX_TEXT = 160
const MAX_LABEL = 40
const MAX_FACT = 80
/** Names a reset for every limit. */
const MAX_TOOLTIP = 300

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, length = MAX_TEXT): string | undefined {
  if (typeof value !== 'string')
    return undefined
  // JSON spells out each control character in six bytes.
  return value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, length) || undefined
}

/** A text that belongs on one line with others. */
function label(value: unknown): string | undefined {
  return text(value, MAX_LABEL)
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A size or an amount: zero or more. */
function amount(value: unknown): number | undefined {
  const parsed = number(value)
  return parsed === undefined || parsed < 0 ? undefined : parsed
}

function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObject) : []
}

function texts(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : []
  return items.flatMap(item => text(item, MAX_FACT) ?? []).slice(0, MAX_PARTS)
}

function percent(value: unknown): number | null {
  const used = number(value)
  return used === undefined ? null : Math.min(100, Math.max(0, used))
}

/** Leaves out missing fields: answers to the panel must be plain JSON. */
function compact<Fields extends object>(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  ) as Fields
}

function entry(row: Json) {
  return {
    title: text(row.title) ?? 'Unnamed',
    subtitle: text(row.subtitle),
    detail: text(row.detail),
    hint: label(row.hint),
    badge: label(row.badge),
    warning: text(row.warning)
  }
}

function meters(value: unknown): Meter[] {
  return objects(value).slice(0, MAX_PARTS).map(meter =>
    compact({
      name: label(meter.name) ?? 'Usage',
      used: percent(meter.used),
      hint: label(meter.hint),
      tooltip: text(meter.tooltip, MAX_TOOLTIP),
      markers: objects(meter.markers).slice(0, MAX_MARKERS).flatMap(marker => {
        const name = label(marker.name)
        const used = percent(marker.used)
        return name && used !== null ? [{ name, used }] : []
      })
    })
  )
}

function samples(value: unknown): Stat['samples'] {
  if (!Array.isArray(value) || value.length === 0)
    return undefined
  const latest: unknown[] = value.slice(-MAX_SAMPLES)
  const series = (index: number) =>
    latest.map(pair => (Array.isArray(pair) ? (amount(pair[index]) ?? 0) : 0))
  return { first: series(0), second: series(1) }
}

function stats(value: unknown): Stat[] {
  return objects(value)
    .slice(0, MAX_PARTS)
    .flatMap(stat => {
      const name = label(stat.name)
      const reading = label(stat.value)
      return name && reading
        ? [compact({ name, value: reading, hint: label(stat.hint), samples: samples(stat.samples) })]
        : []
    })
}

function gpus(value: unknown): Gpu[] {
  return objects(value)
    .slice(0, MAX_PARTS)
    .flatMap(gpu => {
      const total = amount(gpu.total_mb)
      const used = amount(gpu.used_mb)
      return total && used !== undefined
        ? [compact({ name: label(gpu.name), total, used, held: amount(gpu.held_mb) ?? 0 })]
        : []
    })
}

/** What a job reserved, or asks for while it waits. The row's own numbers can be measured use instead. */
function size(row: Json): { cores?: number; memory?: number } {
  const reserved = isObject(row.job) ? row.job : {}
  return { cores: amount(reserved.cores), memory: amount(reserved.memory) }
}

function machine(row: Json, jobs: Json[]): Omit<Machine, 'key'> {
  const host = isObject(row.host) ? row.host : {}
  const sizes = jobs.filter(job => text(job.machine) === text(row.title)).map(size)
  return compact({
    ...entry(row),
    os: label(host.os),
    cores: amount(row.cores),
    memory: amount(row.total_mb),
    reserved: {
      cores: sizes.reduce((sum, { cores = 0 }) => sum + cores, 0),
      memory: sizes.reduce((sum, { memory = 0 }) => sum + memory, 0)
    },
    kept: { cores: amount(host.reserved_cpu) ?? 0, memory: amount(host.reserved_mem) ?? 0 },
    meters: meters(row.meters),
    gpus: gpus(host.vram),
    stats: stats(row.stats),
    facts: texts(row.facts)
  })
}

function job(row: Json): Omit<Job, 'key'> {
  return compact({
    ...entry(row),
    // Says what the other fields do.
    subtitle: undefined,
    ...size(row),
    machine: text(row.machine),
    priority: label(row.priority),
    project: (isObject(row.job) ? label(row.job.project) : undefined) ?? label(row.who),
    waitShort: text(row.wait_short),
    at: number(row.at),
    facts: texts(row.facts)
  })
}

function account(row: Json): Omit<Account, 'key'> {
  return compact({ ...entry(row), provider: label(row.provider), meters: meters(row.meters) })
}

/** Parses rows and gives each a unique key that stays the same while its row does. */
function list<Item>(rows: Json[], limit: number, parse: (row: Json) => Item): (Item & { key: string })[] {
  const seen = new Map<string, number>()
  return rows.slice(0, limit).map(row => {
    const name =
      text(row.id) ?? [row.title, row.provider, row.account].flatMap(part => text(part) ?? []).join('/')
    const count = seen.get(name) ?? 0
    seen.set(name, count + 1)
    return { ...parse(row), key: `${name}#${count}` }
  })
}

function isFailure(row: Json): boolean {
  const badge = label(row.badge)
  return badge ? badge === 'failed' || badge === 'lost' : (number(row.exit_code) ?? 0) !== 0
}

/** Starts with a letter or digit, so that takt can't take it for an option. */
function jobId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9][\w.-]{0,99}$/i.test(value) ? value : undefined
}

/** Takes rows from newest to oldest. Jobs without a title may have nothing in common, so they stay apart. */
function failures(rows: Json[]): Failure[] {
  const groups = new Map<string, Failure>()
  const jobs = list(rows, rows.length, row => ({ ...job(row), id: jobId(row.id), isNamed: text(row.title) !== undefined }))
  for (const { isNamed, ...item } of jobs) {
    const group = JSON.stringify(isNamed ? [item.title, item.project, item.machine] : [item.key])
    const state = item.badge ?? 'failed'
    const known = groups.get(group)
    if (!known) {
      groups.set(group, compact({ ...item, group, states: [{ name: state, count: 1 }], earlier: [] }))
      continue
    }
    const counted = known.states.find(({ name }) => name === state)
    if (counted)
      counted.count += 1
    else
      known.states.push({ name: state, count: 1 })
    if (known.earlier.length < MAX_EARLIER)
      known.earlier.push(compact({ state, at: item.at }))
  }
  return [...groups.values()].slice(0, MAX_FAILURES)
}

function isAnswer(json: unknown): json is Json {
  return isObject(json) && (Array.isArray(json.rows) || typeof json.summary === 'string')
}

export function parseFleet(json: unknown): Fleet | null {
  if (!isAnswer(json))
    return null
  const rows = objects(json.rows)
  const ofKind = (kind: string) => rows.filter(row => row.kind === kind)
  const machines = ofKind('machine')
  const running = ofKind('job')
  const queued = ofKind('queue')
  const failed = objects(json.log)
    .filter(isFailure)
    .sort((first, second) => (number(second.at) ?? 0) - (number(first.at) ?? 0))
  return compact({
    summary: text(json.summary),
    wait: text(json.wait),
    empty: text(json.empty),
    totals: { machines: machines.length, running: running.length, queued: queued.length },
    machines: list(machines, MAX_MACHINES, row => machine(row, running)),
    running: list(running, MAX_JOBS, job),
    queued: list(queued, MAX_JOBS, job),
    failures: failures(failed)
  })
}

export function parseAccounts(json: unknown): Accounts | null {
  if (!isAnswer(json))
    return null
  const rows = objects(json.rows)
  return compact({
    summary: text(json.summary),
    empty: text(json.empty),
    total: rows.length,
    accounts: list(rows, MAX_ACCOUNTS, account)
  })
}
