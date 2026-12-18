// Takes from Takt's JSON only what the panel shows. Every field may be missing or of another type.
import { join } from './format'
import { accountOffers, jobOffers, machineOffers, safeId } from './offers'
import { projectKey } from './project-key'
import { MAX_LABEL, SHOWN_FAILURES } from './protocol'
import type { Account, Accounts, Failure, Fleet, Gpu, HistoryEntry, Job, LoggedJob, Machine, MachineSettings, Meter, Stat } from './protocol'

export type Json = Record<string, unknown>

// Orca refuses answers above 1 MiB or 10,000 objects.
const MAX_JOBS = 50
const MAX_MACHINES = 20
const MAX_ACCOUNTS = 20
const MAX_PARTS = 6
const MAX_MARKERS = 4
const MAX_SAMPLES = 20
/** Far more than Takt logs. */
const MAX_FAILED = 200
const MAX_FAILURES = 50
const MAX_HISTORY = 60
/** Of those, what happened to machines. */
const MAX_EVENTS = 10
/** Leaves room for what src/takt.ts adds. */
const MAX_BYTES = 1_040_000
const MAX_EARLIER = 4
const MAX_TEXT = 160
const MAX_FACT = 80
/** Names a reset for every limit. */
const MAX_TOOLTIP = 300
/** Often ends with how to fix it. */
const MAX_REASON = 300

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function text(value: unknown, length = MAX_TEXT): string | undefined {
  if (typeof value !== 'string')
    return undefined
  // JSON spells out each control character in six bytes.
  return value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, length) || undefined
}

/** A text that belongs on one line with others. */
export function label(value: unknown): string | undefined {
  return text(value, MAX_LABEL)
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A size or an amount: zero or more. */
export function amount(value: unknown): number | undefined {
  const parsed = number(value)
  return parsed === undefined || parsed < 0 ? undefined : parsed
}

export function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObject) : []
}

function texts(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : []
  return items.flatMap(item => text(item, MAX_FACT) ?? []).slice(0, MAX_PARTS)
}

function flag(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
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

function machineSettings(host: Json, isAdmin: boolean): MachineSettings {
  const isPaused = flag(host.paused)
  return compact({
    jobs: isPaused === undefined ? undefined : !isPaused,
    autoSleep: flag(host.auto_sleep),
    interactive: flag(host.interactive),
    isCoordinator: flag(host.coordinator),
    isAdmin,
    hasPowerCommands: host.overflow === true,
    sleepBlock: text(host.sleep_block, MAX_REASON),
    sleepAfter: amount(host.sleep_after) || undefined,
    keepCores: amount(host.keep_cores) || undefined,
    keepMemory: amount(host.keep_mem) || undefined
  })
}

function machine(row: Json, jobs: Json[], isAdmin: boolean): Omit<Machine, 'key'> {
  const host = isObject(row.host) ? row.host : {}
  const own = jobs.filter(job => text(job.machine) === text(row.title))
  const sizes = own.map(size)
  const settings = machineSettings(host, isAdmin)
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
    facts: texts(row.facts),
    settings,
    offers: machineOffers({
      name: row.title,
      isOnline: host.online,
      canWake: host.can_wake,
      isBusy: own.length > 0,
      settings
    })
  })
}

/** `who` is "Claude · web-shop", and only the project for a job without a requester. */
function requester(row: Json, project: string | undefined): string | undefined {
  const named = isObject(row.job) ? text(row.job.requested_by, MAX_FACT) : undefined
  const who = text(row.who, MAX_FACT)
  return named ?? (who === project ? undefined : who?.replace(` · ${project}`, ''))
}

function job(row: Json): Omit<Job, 'key'> {
  const project = isObject(row.job) ? label(row.job.project) : undefined
  const requestedBy = requester(row, project)
  const id = text(row.id, MAX_FACT)
  const requesterAndId = text(`${requestedBy} · ${id}`, MAX_FACT)
  return compact({
    ...entry(row),
    // Says what the other fields do.
    subtitle: undefined,
    ...size(row),
    machine: text(row.machine),
    priority: label(row.priority),
    project,
    requestedBy,
    waitShort: text(row.wait_short),
    at: number(row.at),
    offers: jobOffers(safeId(row.id), text(row.badge), row.isShared === true, text(row.title) ?? 'Unnamed'),
    facts: texts(row.facts).map(fact => (id && fact === requesterAndId ? id : fact))
  })
}

function account(row: Json): Omit<Account, 'key'> {
  const { title, subtitle } = entry(row)
  return compact({
    ...entry(row),
    provider: label(row.provider),
    meters: meters(row.meters),
    offers: accountOffers({
      provider: row.provider,
      account: row.account,
      canSwitch: row.switch,
      auto: row.auto,
      needsSignIn: row.reauth,
      impact: text(row.impact),
      providerName: title,
      accountName: join(title, subtitle)
    })
  })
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

const FAILED = ['failed', 'lost']
const ENDED = [...FAILED, 'done', 'cancelled']

function jobState(row: Json): string | undefined {
  return label(row.badge) ?? (number(row.exit_code) ? 'failed' : undefined)
}

function entryKind(row: Json): HistoryEntry['kind'] {
  if (row.kind !== undefined && row.kind !== 'recent')
    return 'event'
  return ENDED.includes(jobState(row) ?? '') ? 'ended' : 'unfinished'
}

export function isFailure(row: Json): boolean {
  return entryKind(row) === 'ended' && FAILED.includes(jobState(row) ?? '')
}

function loggedJob(row: Json): Omit<LoggedJob, 'key'> {
  const { offers, ...rest } = job(row)
  return compact({
    ...rest,
    offers: entryKind(row) === 'unfinished' ? offers : undefined,
    // Says what the other fields do, except for a machine event.
    detail: entryKind(row) === 'event' ? text(row.detail) : undefined,
    waitShort: undefined,
    badge: jobState(row),
    id: safeId(row.id)
  })
}

function historyEntry(row: Json): Omit<HistoryEntry, 'key'> {
  return { ...loggedJob(row), kind: entryKind(row) }
}

/** Takes rows from newest to oldest. Jobs without a title may have nothing in common, so they stay apart. */
function failures(rows: Json[]): Failure[] {
  const groups = new Map<string, Failure>()
  const jobs = list(rows, rows.length, row => ({ ...loggedJob(row), isNamed: text(row.title) !== undefined }))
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
  // The panel may show those of one project only.
  const perProject = new Map<string, number>()
  return [...groups.values()]
    .filter(({ project = '' }) => {
      const count = (perProject.get(projectKey(project)) ?? 0) + 1
      perProject.set(projectKey(project), count)
      return count <= SHOWN_FAILURES
    })
    .slice(0, MAX_FAILURES)
}

function failuresByProject(rows: Json[]): Fleet['totals']['failures'] {
  const counts = new Map<string | undefined, number>()
  for (const row of rows) {
    const project = isObject(row.job) ? label(row.job.project) : undefined
    counts.set(project, (counts.get(project) ?? 0) + 1)
  }
  return [...counts].map(([project, count]) => compact({ project, count }))
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

/** The first items that fit. All do, unless most texts are as long as the limits above allow. */
function fitting<Item>(items: Item[], maxBytes: number): Item[] {
  let left = maxBytes
  const end = items.findIndex(item => {
    // And its comma.
    left -= byteLength(item) + 1
    return left < 0
  })
  return end < 0 ? items : items.slice(0, end)
}

/** Takes rows from newest to oldest. What does not fit is an event or an old job. */
function history(rows: Json[], maxBytes: number): HistoryEntry[] {
  const ofKind = (kind: HistoryEntry['kind']) => rows.filter(row => entryKind(row) === kind)
  const chosen = [...ofKind('unfinished'), ...ofKind('ended'), ...ofKind('event').slice(0, MAX_EVENTS)]
  const entries = fitting(list(chosen, MAX_HISTORY, historyEntry), maxBytes)
  const isUnfinished = ({ kind }: HistoryEntry) => kind === 'unfinished'
  return [
    ...entries.filter(isUnfinished),
    ...entries.filter(entry => !isUnfinished(entry)).sort((first, second) => (second.at ?? 0) - (first.at ?? 0))
  ]
}

function isAnswer(json: unknown): json is Json {
  return isObject(json) && (Array.isArray(json.rows) || typeof json.summary === 'string')
}

export function parseFleet(json: unknown): Fleet | null {
  if (!isAnswer(json))
    return null
  const rows = objects(json.rows)
  // Only the jobs that share another's run name it.
  const shared = new Set(rows.flatMap(row => (isObject(row.job) && text(row.job.shares)) || []))
  const withShared = (row: Json) => (shared.has(text(row.id) ?? '') ? { ...row, isShared: true } : row)
  const ofKind = (kind: string) => rows.filter(row => row.kind === kind)
  const machines = ofKind('machine')
  const running = ofKind('job').map(withShared)
  const queued = ofKind('queue').map(withShared)
  const log = objects(json.log).map(withShared).sort((first, second) => (number(second.at) ?? 0) - (number(first.at) ?? 0))
  const failed = log.filter(isFailure).slice(0, MAX_FAILED)
  const fleet = {
    summary: text(json.summary),
    wait: text(json.wait),
    empty: text(json.empty),
    totals: { machines: machines.length, running: running.length, queued: queued.length, history: log.length, failures: failuresByProject(failed) },
    machines: list(machines, MAX_MACHINES, row => machine(row, running, json.admin === true)),
    running: list(running, MAX_JOBS, job),
    queued: list(queued, MAX_JOBS, job)
  }
  const left = MAX_BYTES - byteLength(fleet)
  const recentFailures = fitting(failures(failed), left / 2)
  return compact({
    ...fleet,
    failures: recentFailures,
    history: history(log, left - byteLength(recentFailures))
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
