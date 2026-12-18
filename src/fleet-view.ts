import { view, type Child, type View } from './dom'
import { failedJobs, queuedJobs, runningJobs } from './jobs'
import type { Tools } from './log-view'
import { machineSection } from './machine'
import { emptyState, more, note } from './parts'
import type { Fleet } from './protocol'
import { projectToggle, type Scope } from './this-project'

/** Machines that ran a job since the panel was loaded. They stay open, so that short jobs don't make it jump.
 * One without history has little more to show than its closed line. */
const opened = new Set<string>()

function section(title: string, count: number | undefined, ...content: Child[]): View {
  return view(
    'section',
    {},
    view(
      'header',
      {},
      view('h2', {}, title),
      count === undefined ? null : view('span', { class: 'number' }, String(count))
    ),
    ...content
  )
}

export function fleetView(fleet: Fleet, tools: Tools, scope: Scope | null): Child[] {
  const { totals, wait, machines, running, queued, failures, empty } = fleet
  const names = new Set(machines.map(machine => machine.title))
  const elsewhere = running.filter(job => !job.machine || !names.has(job.machine))
  const withHistory = machines.filter(machine => machine.stats.some(stat => stat.samples))
  for (const machine of withHistory)
    if (running.some(job => job.machine === machine.title))
      opened.add(machine.key)
  // An idle fleet shows at least one machine's history.
  if (opened.size === 0 && withHistory[0])
    opened.add(withHistory[0].key)
  return [
    view(
      'div',
      { class: 'totals' },
      view('b', {}, `${totals.running} running · ${totals.queued} queued`),
      note(wait)
    ),
    scope
      ? view(
          'div',
          { class: 'actions filters' },
          projectToggle(scope),
          scope.isOnly ? note(`Only jobs of ${scope.name}`) : null
        )
      : null,
    machines.length === 0 ? emptyState('No machines', empty) : null,
    machines.map(machine =>
      machineSection(
        machine,
        running.filter(job => job.machine === machine.title),
        opened.has(machine.key),
        tools,
        scope
      )
    ),
    more(totals.machines, machines.length),
    elsewhere.length > 0 ? section('Other running jobs', undefined, runningJobs(elsewhere, tools, scope)) : null,
    totals.running > running.length
      ? section('Running', totals.running, more(totals.running, running.length))
      : null,
    totals.queued > 0
      ? section('Queued', totals.queued, queuedJobs(queued, tools, scope), more(totals.queued, queued.length))
      : null,
    totals.failures.length > 0
      ? section('Recent failures', undefined, failedJobs(failures, totals.failures, tools, scope))
      : null
  ]
}
