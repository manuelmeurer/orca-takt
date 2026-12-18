import { view, type View } from './dom'
import { note } from './parts'
import { projectKey } from './project-key'
import type { Fleet, FocusedProject, Job } from './protocol'

const STORED_ONLY = 'only-this-project'

/** The focused workspace's project, if Takt lists a job of it. */
export type Scope = {
  /** As Takt writes it. */
  name: string
  /** Whether the jobs of other projects are hidden. */
  isOnly: boolean
  has(job: Job): boolean
  setOnly(isOnly: boolean): void
}

type Options = { request: () => Promise<FocusedProject | null>; onChange: () => void }

export function createThisProject({ request, onChange }: Options) {
  let names: string[] = []
  let isOnly = localStorage.getItem(STORED_ONLY) === 'true'
  let isReading = false
  let isOutdated = false

  const has = ({ project }: Job) => project !== undefined && names.includes(projectKey(project))

  return {
    /** After the focus moved, one request at a time. */
    async read(): Promise<void> {
      isOutdated = true
      if (isReading)
        return
      isReading = true
      while (isOutdated) {
        isOutdated = false
        // Without an answer the panel works as if no workspace were focused.
        const next = (await request().catch(() => null))?.names ?? []
        if (next.join('\n') === names.join('\n'))
          continue
        names = next
        onChange()
      }
      isReading = false
    },

    scope({ running, queued, failures, history }: Fleet): Scope | null {
      const name = [...running, ...queued, ...failures, ...history].find(has)?.project
      if (!name)
        return null
      return {
        name,
        isOnly,
        has,
        setOnly(next) {
          isOnly = next
          localStorage.setItem(STORED_ONLY, String(next))
          onChange()
        }
      }
    }
  }
}

export function inScope<Item extends Job>(jobs: Item[], scope: Scope | null): Item[] {
  return scope?.isOnly ? jobs.filter(scope.has) : jobs
}

export function hiddenNote(count: number): View | null {
  if (count === 0)
    return null
  return note(count === 1 ? '1 job of another project is hidden' : `${count} jobs of other projects are hidden`, 'note hidden-jobs')
}

export function projectToggle({ name, isOnly, setOnly }: Scope, label = 'This project'): View {
  return view(
    'button',
    {
      key: 'project',
      type: 'button',
      'aria-pressed': String(isOnly),
      title: isOnly ? `Only jobs of ${name} are shown` : `Show only jobs of ${name}`,
      onclick: () => setOnly(!isOnly)
    },
    label
  )
}
