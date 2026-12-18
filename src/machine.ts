import { machineConsequences } from './action-words'
import { view, type View } from './dom'
import { join, memory, percent } from './format'
import { runningJobs } from './jobs'
import type { Tools } from './log-view'
import { buttonRow, note, settingRow, tone } from './parts'
import type { Action, Gpu, Job, Machine, Meter, Stat } from './protocol'
import type { Scope } from './this-project'

/** Percentages stack on one baseline; rates, such as read and write, grow up and down from it. */
function history({ name, value, samples }: Stat): View | null {
  if (!samples)
    return null
  const stacked = value.includes('%')
  const top = stacked ? 100 : Math.max(1, ...samples.first, ...samples.second)
  const height = (sample: number) => `height:${Math.min(100, (sample / top) * 100).toFixed(1)}%`
  return view(
    'span',
    {
      class: `history ${stacked ? 'stacked' : 'mirrored'}`,
      'data-stat': name,
      role: 'img',
      'aria-label': `${name} history`
    },
    ...samples.first.map((first, index) =>
      view(
        'i',
        {},
        view('b', { style: height(first) }),
        view('b', { style: height(samples.second[index] ?? 0) })
      )
    )
  )
}

/** As many whole parts as fit on one line. */
function fitting(className: string, parts: string[]): View {
  return view(
    'span',
    { class: `fitting ${className}` },
    ...parts.map((part, index) => view('span', {}, index === 0 ? part : ` · ${part}`))
  )
}

function statCell(stat: Stat, index: number): View {
  const [value, ...rest] = stat.value.split(' · ')
  return view(
    'li',
    { key: `${index}` },
    history(stat),
    view(
      'span',
      { class: 'reading', title: join(stat.value, stat.hint) },
      view('span', {}, view('small', {}, stat.name), view('b', {}, value ?? '')),
      fitting('hint', [...rest, ...(stat.hint?.split(' · ') ?? [])])
    )
  )
}

type Segment = { share: number; className: string; priority?: string; title?: string }

function bar(label: string, captions: string[], segments: Segment[], used?: number | null, title?: string): View {
  const caption = join(...captions)
  const parts = segments.map(({ share, className, priority, title: content }, index) =>
    view('i', {
      key: `${index}`,
      class: className,
      'data-priority': priority,
      title: content,
      style: `width:${Math.min(100, share * 100).toFixed(2)}%`
    })
  )
  const contents = segments.flatMap(({ title: content }) => content ?? [])
  return view(
    'div',
    { class: 'capacity' },
    view('span', { class: 'label', title }, label),
    view('span', { class: 'caption', title: caption }, fitting('', captions)),
    view(
      'span',
      { class: 'bar', role: 'img', 'aria-label': `${label}: ${[title, caption, ...contents].filter(Boolean).join(', ')}` },
      parts,
      used ? view('em', { title: `${percent(used)} in use`, style: `left:${used.toFixed(1)}%` }) : null
    )
  )
}

function plainMeter({ name, used, hint, tooltip, markers }: Meter): View {
  const limits = markers.map(marker => `${marker.name} ${percent(marker.used)}`)
  const captions = [used === null ? 'no reading' : percent(used), hint, tooltip, ...limits]
  return bar(name, captions.flatMap(caption => caption ?? []), used === null ? [] : [{ share: used / 100, className: 'used' }])
}

/** CPU and memory are split by the jobs that reserved them. */
function meterBar(meter: Meter, machine: Machine, jobs: Job[]): View {
  const { name, used, hint } = meter
  const isCpu = name === 'CPU'
  const field = isCpu ? 'cores' : 'memory'
  const total = machine[field]
  if (!total || !(isCpu || name === 'RAM'))
    return plainMeter(meter)
  const format = isCpu ? String : memory
  const kept = machine.kept[field]
  const segments: Segment[] = jobs.flatMap(job => {
    const amount = job[field]
    const title = `${job.title} ${format(amount ?? 0)}`
    return amount ? [{ share: amount / total, className: 'share', priority: job.priority, title }] : []
  })
  if (kept)
    segments.push({ share: kept / total, className: 'held', title: `${format(kept)} kept for interactive use` })
  const reading = isCpu && used !== null ? `${percent(used)} busy` : hint
  const captions = [
    `${format(machine.reserved[field])} of ${format(total)}${isCpu ? ' cores' : ''} reserved`,
    kept ? `${format(kept)} kept` : undefined,
    used === null ? 'no reading' : reading
  ]
  return bar(isCpu ? name : 'Memory', captions.flatMap(caption => caption ?? []), segments, used)
}

function gpuLabel(gpus: Gpu[], index: number): string {
  return gpus.length > 1 ? `VRAM ${index + 1}` : 'VRAM'
}

function gpuBar({ name, used, total, held }: Gpu, index: number, gpus: Gpu[]): View {
  const segments: Segment[] = [{ share: used / total, className: 'used' }]
  if (held)
    segments.push({ share: held / total, className: 'held', title: `${memory(held)} kept back` })
  const free = `${memory(Math.max(0, total - used - held))} free`
  return bar(gpuLabel(gpus, index), [`${memory(used)} of ${memory(total)} used`, free], segments, undefined, name)
}

/** The machine's kind, which opens to all readings in full: the boxes above show what fits. */
function readings({ subtitle, hint, detail, stats, gpus, facts }: Machine): View | null {
  const kind = join(subtitle, hint)
  const lines = [
    ...stats.map(stat => `${stat.name}: ${join(stat.value, stat.hint)}`),
    ...gpus.flatMap((gpu, index) => (gpu.name ? `${gpuLabel(gpus, index)}: ${gpu.name}` : [])),
    ...(stats.length === 0 && detail ? [detail] : []),
    ...facts
  ]
  if (lines.length === 0)
    return note(kind)
  return view(
    'details',
    { class: 'readings' },
    view('summary', {}, view('span', { class: 'note' }, kind || 'All readings')),
    lines.map((line, index) => view('p', { key: `${index}`, class: 'note' }, line))
  )
}

function offerButton(name: Action['name'], machine: Machine, { controls }: Tools): View | null {
  const offer = machine.offers?.find(({ action }) => action.name === name)
  return controls.button(offer, `machine-${machine.key}-${name}`, () =>
    offer ? machineConsequences(offer.action, machine) : []
  )
}

const SETTINGS = [
  ['jobs', 'Run jobs'],
  ['autoSleep', 'Automatic sleep'],
  ['interactive', 'Interactive mode']
] as const

/** Closed until asked for, as a machine opens by itself when it runs a job. */
function settingsPart(machine: Machine, jobs: Job[], tools: Tools): View | null {
  const { key, badge, settings } = machine
  const { isCoordinator, isAdmin, sleepBlock } = settings
  const rows = SETTINGS.flatMap(([name, label]) => {
    const isOn = settings[name]
    if (isOn === undefined || (name === 'autoSleep' && isCoordinator))
      return []
    const state = name === 'jobs' && badge?.toLowerCase() === 'draining' ? 'draining' : isOn ? 'on' : 'off'
    return [settingRow(label, state, offerButton(name, machine, tools))]
  })
  if (rows.length === 0)
    return null
  const sleepNote = isCoordinator
    ? "Never sleeps, as Takt's coordinator runs on it."
    : sleepBlock
      ? `Takt can't put it to sleep: ${sleepBlock}`
      : jobs.length > 0 && 'It can be put to sleep when no job runs on it.'
  return view(
    'details',
    { class: 'readings' },
    view('summary', { id: `machine-${key}-settings` }, view('span', { class: 'note' }, 'Settings')),
    view('ul', { class: 'settings' }, ...rows),
    buttonRow(offerButton('sleep', machine, tools)),
    note(sleepNote || undefined),
    isAdmin ? null : note("Takt lets only the coordinator's machine change these from here. On the machine itself, use takt machine set.")
  )
}

/** CPU and memory on the machine's own line, while its details are closed. */
function brief(meters: Meter[]): View | null {
  const readings = meters.slice(0, 2).map(({ name, used }, index) =>
    view(
      'span',
      { key: `${index}` },
      view('small', {}, name === 'RAM' ? 'MEM' : name),
      view('span', { class: 'bar' }, view('i', { class: 'used', style: `width:${used ?? 0}%` })),
      view('b', {}, used === null ? '–' : percent(used))
    )
  )
  return readings.length > 0 ? view('span', { class: 'brief' }, readings) : null
}

export function machineSection(machine: Machine, jobs: Job[], open: boolean, tools: Tools, scope: Scope | null): View {
  const { key, title, badge, os, warning, meters, gpus, stats } = machine
  const isReady = tone(badge) === 'good'
  return view(
    'section',
    { key, class: 'machine', 'aria-label': title },
    view(
      'details',
      { open },
      view(
        'summary',
        {},
        view('span', { class: `dot ${tone(badge)}` }),
        view('b', { class: 'title', title }, title),
        brief(meters),
        os ? view('span', { class: 'os' }, os) : null,
        badge ? view('span', { class: isReady ? 'unseen' : `badge ${tone(badge)}` }, badge) : null
      ),
      view(
        'div',
        { class: 'hardware' },
        stats.length > 0 ? view('ul', { class: 'stats', 'aria-label': `${title} readings` }, stats.map(statCell)) : null,
        view('div', {}, ...meters.map(meter => meterBar(meter, machine, jobs)), ...gpus.map(gpuBar)),
        buttonRow(offerButton('wake', machine, tools)),
        readings(machine),
        settingsPart(machine, jobs, tools)
      )
    ),
    note(warning, 'warning-text'),
    runningJobs(jobs, tools, scope)
  )
}
