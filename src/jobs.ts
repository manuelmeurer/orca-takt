import { view, type Child, type View } from './dom'
import { ago, join, memory } from './format'
import { logView, type LogTools } from './log-view'
import { note } from './parts'
import type { Failure, Job } from './protocol'

/** By key, as a job's row is drawn anew when it goes from the queue to a machine, or fails. */
const openJobs = new Set<string>()

/** Whether the row above already says all of it. A failed job's row does not name its size. */
function repeatsRow(text: string, { project, machine, cores, memory: megabytes }: Job, isFailed: boolean): boolean {
  const said = isFailed
    ? [project, machine]
    : [
        project,
        'Reserved',
        'Asked',
        cores !== undefined && `${cores} cores`,
        megabytes !== undefined && memory(megabytes),
        megabytes !== undefined && `${megabytes} MB`
      ]
  return text.split(' · ').every(part => said.includes(part.replace(/ (reserved|asked)$/, '')))
}

/** A failed job's own part: its key lasts when a newer failure joins, and it is told when its row opens or closes. */
type FailedPart = { key: string; content: (isOpen: boolean) => Child[]; onToggle: () => void }

function jobRow(job: Job, columns: Child[], failed?: FailedPart): View {
  const isFailed = failed !== undefined
  const rowKey = failed?.key ?? job.key
  const { key, title, priority, project, badge, at, warning, waitShort, detail, facts } = job
  const reason = isFailed ? undefined : (waitShort ?? warning)
  const details = [...new Set([detail ?? '', ...facts])].filter(text => text && !repeatsRow(text, job, isFailed))
  // A job that fails while its row is open keeps it open, also in a row with earlier failures.
  const keys = [rowKey, key]
  const isOpen = keys.some(name => openJobs.has(name))
  if (isOpen)
    keys.forEach(name => openJobs.add(name))
  return view(
    'li',
    { key: rowKey },
    view(
      'details',
      {
        class: isFailed ? 'job failed' : 'job',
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
          failed?.onToggle()
        }
      },
      view(
        'summary',
        { id: `job-${key}` },
        view('span', { class: 'priority' }, priority ?? '–'),
        view(
          'span',
          { class: 'name', title },
          view('b', {}, title),
          project ? view('span', { class: 'project' }, project) : null
        ),
        ...columns,
        reason ? view('span', { class: 'reason', title: reason }, reason) : null
      ),
      view(
        'div',
        { class: 'more' },
        isFailed ? note(join(badge ?? 'failed', at !== undefined && `ended ${ago(at)}`), 'state danger') : null,
        warning !== reason ? note(warning, 'warning-text') : null,
        details.map((text, index) => view('p', { key: `${index}` }, text)),
        ...(failed?.content(isOpen) ?? [])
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

function sizedJobs(label: string, jobs: Job[]): View {
  const rows = jobs.map(job => jobRow(job, [...size(job), time(job.hint)]))
  return view('ul', { class: 'jobs', 'aria-label': label }, rows)
}

export function runningJobs(jobs: Job[]): View | null {
  return jobs.length > 0 ? sizedJobs('Running jobs', jobs) : null
}

export function queuedJobs(jobs: Job[]): View {
  return sizedJobs('Queued jobs', jobs)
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

function earlierFailures({ states, earlier }: Failure): View | null {
  if (earlier.length === 0)
    return null
  const hidden = states.reduce((sum, { count }) => sum + count, 0) - 1 - earlier.length
  const times = earlier.map(({ state, at }) => stateAt(state, at)).join(', ')
  return note(`Before that: ${times}${hidden > 0 ? ` and ${hidden} more` : ''}`)
}

export function failedJobs(failures: Failure[], tools: LogTools): View {
  const rows = failures.map(failure => {
    const { id, group, machine } = failure
    return jobRow(failure, [view('span', { class: 'when' }, join(when(failure), machine))], {
      key: group,
      // A closed row asks for no log, which may hold secrets.
      content: isOpen => [earlierFailures(failure), isOpen ? logView(failure, tools) : null],
      onToggle: () => {
        // On opening too: it may have failed after the row was closed.
        if (id)
          tools.logs.retry(id)
        tools.redraw()
      }
    })
  })
  return view('ul', { class: 'jobs', 'aria-label': 'Recent failures' }, rows)
}
