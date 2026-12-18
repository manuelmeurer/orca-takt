import { cancelConsequences } from './action-words'
import { view, type Child, type View } from './dom'
import { ago, join, memory, since } from './format'
import { logView, type Tools } from './log-view'
import { buttonRow, more, note, tone } from './parts'
import { SHOWN_FAILURES } from './protocol'
import type { Failure, Fleet, HistoryEntry, Job } from './protocol'
import { hiddenNote, inScope, type Scope } from './this-project'

/** By key, as a job's row is drawn anew when it goes from the queue to a machine, or fails. */
const openJobs = new Set<string>()

/** Whether the row above already says all of it. The row of a logged job does not name its size. */
function repeatsRow(text: string, { project, requestedBy, machine, cores, memory: megabytes }: Job, isLogged: boolean): boolean {
  const said = isLogged
    ? [project, requestedBy, machine]
    : [
        project,
        requestedBy,
        'Reserved',
        'Asked',
        cores !== undefined && `${cores} cores`,
        megabytes !== undefined && memory(megabytes),
        megabytes !== undefined && `${megabytes} MB`
      ]
  return text.split(' · ').every(part => said.includes(part.replace(/ (reserved|asked)$/, '')))
}

/** What the row of a job from Takt's log has of its own. */
type LoggedPart = {
  rowKey: string
  /** The row is open if one of these is in `openJobs`. */
  keys: string[]
  elementId: string
  /** For a row that does not say it all. */
  state?: string
  tone: string
  content: (isOpen: boolean) => Child[]
  onToggle: () => void
}

function cancelButton(job: Job, elementId: string, { controls }: Tools): View | null {
  const offer = job.offers?.[0]
  if (offer?.action.name !== 'cancel')
    return null
  const { job: id, isRunning } = offer.action
  return buttonRow(controls.button(offer, `${elementId}-cancel`, () => cancelConsequences(job, id, isRunning)))
}

function jobRow(job: Job, columns: Child[], scope: Scope | null, tools: Tools, logged?: LoggedPart): View {
  const { key, title, priority, project, requestedBy, warning, waitShort, detail, facts } = job
  const { rowKey, keys, elementId } = logged ?? { rowKey: key, keys: [key], elementId: `job-${key}` }
  const reason = logged ? undefined : (waitShort ?? warning)
  const details = [...new Set([detail ?? '', ...facts])].filter(
    text => text && !repeatsRow(text, job, logged !== undefined)
  )
  // Nothing to tell apart while the others are hidden.
  const isMarked = scope !== null && !scope.isOnly && scope.has(job)
  const isOpen = keys.some(name => openJobs.has(name))
  if (isOpen)
    keys.forEach(name => openJobs.add(name))
  return view(
    'li',
    { key: rowKey },
    view(
      'details',
      {
        class: ['job', logged && `logged ${logged.tone}`, isMarked && 'mine'].filter(Boolean).join(' '),
        'data-priority': priority,
        open: isOpen,
        ontoggle: event => {
          const isOpenNow = (event.currentTarget as HTMLDetailsElement).open
          // Also comes after a row was drawn open.
          if (isOpenNow === openJobs.has(rowKey))
            return
          for (const name of keys)
            if (isOpenNow)
              openJobs.add(name)
            else
              openJobs.delete(name)
          logged?.onToggle()
        }
      },
      view(
        'summary',
        { id: elementId },
        view('span', { class: 'priority' }, priority ?? '–'),
        view(
          'span',
          { class: 'name', title },
          view('b', {}, title),
          project ? view('span', { class: 'project' }, project) : null,
          isMarked ? view('span', { class: 'unseen' }, 'this project') : null
        ),
        ...columns,
        reason ? view('span', { class: 'reason', title: reason }, reason) : null
      ),
      view(
        'div',
        { class: 'more' },
        note(logged?.state, 'state'),
        warning !== reason ? note(warning, 'warning-text') : null,
        note(requestedBy && `Requested by ${requestedBy}`),
        details.map((text, index) => view('p', { key: `${index}` }, text)),
        ...(logged?.content(isOpen) ?? []),
        cancelButton(job, elementId, tools)
      )
    )
  )
}

/** "8 cores", of which a narrow panel shows only "8c". */
function size({ cores, memory: megabytes }: Job): Child[] {
  return [
    view(
      'span',
      { class: 'number cores' },
      cores === undefined ? null : view('span', {}, String(cores)),
      cores === undefined ? null : view('span', { class: 'unit' }, cores === 1 ? ' core' : ' cores')
    ),
    view('span', { class: 'number memory' }, megabytes === undefined ? '' : memory(megabytes))
  ]
}

function time(text: string | undefined): View {
  return view('span', { class: 'number time' }, text?.replace(/^wait /, '') ?? '')
}

function jobList(label: string, rows: View[]): View | null {
  return rows.length > 0 ? view('ul', { class: 'jobs', 'aria-label': label }, rows) : null
}

function sizedJobs(label: string, jobs: Job[], tools: Tools, scope: Scope | null): Child[] {
  const shown = inScope(jobs, scope)
  return [
    jobList(label, shown.map(job => jobRow(job, [...size(job), time(job.hint)], scope, tools))),
    hiddenNote(jobs.length - shown.length)
  ]
}

export function runningJobs(jobs: Job[], tools: Tools, scope: Scope | null): Child[] {
  return sizedJobs('Running jobs', jobs, tools, scope)
}

export function queuedJobs(jobs: Job[], tools: Tools, scope: Scope | null): Child[] {
  return sizedJobs('Queued jobs', jobs, tools, scope)
}

/** "failed 5m ago" for one, "lost 1×, failed 2× · 5m ago" for several. */
function when({ states, at }: Failure): string {
  const [first] = states
  if (states.length === 1 && first?.count === 1)
    return stateAt(first.name, at)
  const counts = states.map(({ name, count }) => `${name} ${count}×`).join(', ')
  return join(counts, at !== undefined && ago(at))
}

function stateAt(state: string, at: number | undefined): string {
  return at === undefined ? state : `${state} ${ago(at)}`
}

function total(counts: { count: number }[]): number {
  return counts.reduce((sum, { count }) => sum + count, 0)
}

function earlierFailures(failure: Failure): View | null {
  const { earlier, states } = failure
  if (earlier.length === 0)
    return null
  const hidden = total(states) - 1 - earlier.length
  const times = earlier.map(({ state, at }) => stateAt(state, at)).join(', ')
  return note(`Before that: ${times}${hidden > 0 ? ` and ${hidden} more` : ''}`)
}

function whenAndWhere(text: string, machine: string | undefined): View {
  return view('span', { class: 'when' }, join(text, machine))
}

/** `totals` also counts the failures that `failures` leaves out. */
export function failedJobs(failures: Failure[], totals: Fleet['totals']['failures'], tools: Tools, scope: Scope | null): Child[] {
  const shown = inScope(failures, scope).slice(0, SHOWN_FAILURES)
  const ofProject = total(inScope(totals, scope))
  const rows = shown.map(failure => {
    const { key, group, machine, badge, at } = failure
    return jobRow(failure, [whenAndWhere(when(failure), machine)], scope, tools, {
      // Lasts when a newer failure joins.
      rowKey: group,
      // A job that fails while its row is open keeps it open, also in a row with earlier failures.
      keys: [group, key],
      elementId: `job-${key}`,
      state: join(badge ?? 'failed', at !== undefined && `ended ${ago(at)}`),
      tone: 'danger',
      // A closed row asks for no log, which may hold secrets.
      content: isOpen => [earlierFailures(failure), isOpen ? logView(failure, `log-${group}`, tools) : null],
      onToggle: tools.redraw
    })
  })
  return [
    jobList('Recent failures', rows),
    more(ofProject, total(shown.flatMap(({ states }) => states))),
    hiddenNote(total(totals) - ofProject)
  ]
}

/** Takt gives an unfinished job the time it started, or was queued. */
function historyState({ kind, badge, at }: HistoryEntry): string {
  if (kind === 'event')
    return stateAt('machine event', at)
  if (kind === 'ended')
    return stateAt(badge ?? 'ended', at)
  const state = badge ?? 'not finished'
  return at === undefined ? state : `${state} for ${since(at)}`
}

/** Open rows here and in the fleet's lists don't affect each other, also for the same job. */
export function historyJobs(entries: HistoryEntry[], tools: Tools, scope: Scope | null): View | null {
  const rows = entries.map(entry => {
    const { key, kind, badge, hint, machine } = entry
    const rowKey = `history-${key}`
    return jobRow(entry, [whenAndWhere(historyState(entry), machine), time(hint)], scope, tools, {
      rowKey,
      keys: [rowKey],
      elementId: rowKey,
      tone: kind === 'event' ? 'warning' : tone(badge),
      content: isOpen => [
        kind === 'unfinished' ? note('Its log can be read here once it has ended.') : null,
        kind === 'ended' && isOpen ? logView(entry, `log-${rowKey}`, tools) : null
      ],
      onToggle: tools.redraw
    })
  })
  return jobList('Recent jobs', rows)
}
