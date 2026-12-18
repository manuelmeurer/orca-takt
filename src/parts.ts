// What the views share.
import { view, type Child, type View } from './dom'
import { oldData } from './format'
import type { Poll } from './poll'
import type { Problem, Snapshot } from './protocol'

const PROBLEMS: Record<Problem['kind'], { title: string; help: string }> = {
  missing: {
    title: 'Takt was not found',
    help: 'Looked on PATH, in /opt/homebrew/bin and in /usr/local/bin.'
  },
  unreachable: {
    title: "Takt's coordinator can't be reached",
    help: 'Run takt status in a terminal to see why.'
  },
  timeout: {
    title: 'Takt did not answer in time',
    help: "Takt's coordinator may be unreachable, for example because it is asleep."
  },
  'too-large': { title: "Takt's answer was too large", help: 'Trying again.' },
  invalid: {
    title: "Takt's answer could not be read",
    help: 'This plugin may not support the installed Takt version.'
  },
  failed: { title: 'Takt reported an error', help: 'Trying again.' },
  worker: {
    title: "The plugin's worker is not answering",
    help: 'See orca plugin logs, or restart the plugin in Settings.'
  }
}

export function note(text: string | undefined, className = 'note'): View | null {
  return text ? view('p', { class: className }, text) : null
}

export function notes(texts: string[], className = 'note'): View[] {
  return texts.map((text, index) => view('p', { key: `${index}`, class: className }, text))
}

export function buttonRow(button: View | null, key?: string): View | null {
  return button && view('div', { key, class: 'actions' }, button)
}

/** A setting's state, and the button that changes it. */
export function settingRow(name: string, state: string, button: View | null): View {
  return view('li', {}, view('span', {}, name), view('b', {}, state), button)
}

export function more(total: number, shown: number): View | null {
  return total > shown ? note(`${total - shown} more not shown`) : null
}

export function emptyState(title: string, help?: string): View {
  return view('div', { class: 'empty' }, view('strong', {}, title), note(help))
}

export function problemTitle(kind: Problem['kind']): string {
  return PROBLEMS[kind].title
}

function problemNotice({ problem, data, fetchedAt }: Snapshot<unknown>): View | null {
  if (!problem)
    return null
  const { title, help } = PROBLEMS[problem.kind]
  return view(
    'div',
    { class: `notice ${data ? 'warning' : 'danger'}`, role: 'status' },
    view('strong', {}, title),
    note(problem.message),
    note(help),
    data && fetchedAt ? note(oldData(fetchedAt), 'old') : null
  )
}

/** The problem or the data's age, if it matters, above the last good data; a placeholder before the first answer. */
export function polled<Data>({ snapshot, old }: Poll<Data>, render: (data: Data, snapshot: Snapshot<Data>) => Child[]): Child[] {
  const { data, problem, fetchedAt } = snapshot
  return [
    problemNotice(snapshot),
    old && !problem && fetchedAt ? note(oldData(fetchedAt), 'old') : null,
    data ? view('div', { key: 'data', class: 'data' }, ...render(data, snapshot)) : null,
    !data && !problem
      ? view(
          'div',
          { class: 'skeleton', role: 'status', 'aria-label': 'Asking Takt' },
          ...[1, 2, 3, 4].map(() => view('i'))
        )
      : null
  ]
}

const BADGE_TONES: Record<string, string> = {
  ready: 'good',
  selected: 'good',
  running: 'good',
  queued: 'warning',
  'jobs off': 'warning',
  failed: 'danger',
  lost: 'danger'
}

export function tone(badge: string | undefined): string {
  return BADGE_TONES[badge?.toLowerCase() ?? ''] ?? 'neutral'
}
