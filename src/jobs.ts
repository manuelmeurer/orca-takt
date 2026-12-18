import { view, type Child, type View } from './dom'
import { ago, join, memory } from './format'
import { note } from './parts'
import type { Job } from './protocol'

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

function jobRow(job: Job, columns: Child[], isFailed = false): View {
  const { key, title, priority, project, badge, at, warning, waitShort, detail, facts } = job
  const reason = isFailed ? undefined : (waitShort ?? warning)
  const details = [...new Set([detail ?? '', ...facts])].filter(text => text && !repeatsRow(text, job, isFailed))
  return view(
    'li',
    { key },
    view(
      'details',
      {
        class: isFailed ? 'job failed' : 'job',
        'data-priority': priority,
        open: openJobs.has(key),
        ontoggle: event => {
          if ((event.currentTarget as HTMLDetailsElement).open)
            openJobs.add(key)
          else
            openJobs.delete(key)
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
        details.map((text, index) => view('p', { key: `${index}` }, text))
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

export function failedJobs(jobs: Job[]): View {
  const rows = jobs.map(job => {
    const state = job.badge ?? 'failed'
    const when = job.at === undefined ? state : `${state} ${ago(job.at)}`
    return jobRow(job, [view('span', { class: 'when' }, join(when, job.machine))], true)
  })
  return view('ul', { class: 'jobs', 'aria-label': 'Recent failures' }, rows)
}
