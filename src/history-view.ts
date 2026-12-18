import { view, type Child, type View } from './dom'
import { historyJobs } from './jobs'
import type { LogTools } from './log-view'
import { emptyState, more, note, tone } from './parts'
import type { Fleet, HistoryEntry } from './protocol'
import { hiddenNote, inScope, projectToggle, type Scope } from './this-project'

const SEARCH_ID = 'history-search'

/** What the person is looking for, until the panel closes. */
export type HistoryFilter = { search: string; isFailedOnly: boolean }

function fold(text: string): string {
  return text.normalize().toLowerCase()
}

/** Each word may be in another field: "claude atlas". */
function matches({ title, project, requestedBy, machine, id }: HistoryEntry, search: string): boolean {
  const fields = fold([title, project, requestedBy, machine, id].join(' · '))
  return fold(search).split(/\s+/).every(word => fields.includes(word))
}

function isFailed({ kind, badge }: HistoryEntry): boolean {
  return kind === 'ended' && tone(badge) === 'danger'
}

function counted(entries: HistoryEntry[]): string {
  const noun = entries.some(({ kind }) => kind === 'event') ? 'entries' : 'jobs'
  return `${entries.length} recent ${noun}`
}

function unsearched(count: number): View | null {
  return note(count > 0 ? (count === 1 ? '1 older entry was not searched' : `${count} older entries were not searched`) : undefined)
}

export function historyView({ history, totals, empty }: Fleet, filter: HistoryFilter, tools: LogTools, scope: Scope | null): Child[] {
  if (history.length === 0)
    return [emptyState('No recent jobs', empty)]
  const { search, isFailedOnly } = filter
  const ofProject = inScope(history, scope)
  const found = ofProject.filter(entry => matches(entry, search) && (!isFailedOnly || isFailed(entry)))
  const isSearched = search.trim() !== '' || isFailedOnly
  const isFiltered = isSearched || (scope?.isOnly ?? false)
  const hidden = history.filter(entry => !ofProject.includes(entry))
  const hiddenEvents = hidden.filter(({ kind }) => kind === 'event').length

  const change = (next: Partial<HistoryFilter>) => {
    Object.assign(filter, next)
    tools.redraw()
  }
  const stateButton = (label: string, value: boolean): View =>
    view(
      'button',
      { type: 'button', 'aria-pressed': String(isFailedOnly === value), onclick: () => change({ isFailedOnly: value }) },
      label
    )
  const showAll = () => {
    scope?.setOnly(false)
    change({ search: '', isFailedOnly: false })
    // The button is gone now.
    document.getElementById(SEARCH_ID)?.focus()
  }

  return [
    view('input', {
      id: SEARCH_ID,
      class: 'search',
      type: 'search',
      placeholder: 'Search recent jobs',
      'aria-label': 'Search recent jobs by title, project, requester, machine or ID',
      autocomplete: 'off',
      spellcheck: 'false',
      value: search,
      oninput: event => change({ search: (event.currentTarget as HTMLInputElement).value })
    }),
    view(
      'div',
      { class: 'actions filters', role: 'group', 'aria-label': 'Filter' },
      stateButton('All', false),
      stateButton('Failed', true),
      scope ? projectToggle(scope) : null,
      view('span', { class: 'note', role: 'status' }, isFiltered ? `${found.length} of ${history.length} match` : counted(history))
    ),
    hiddenNote(hidden.length - hiddenEvents, hiddenEvents),
    found.length > 0
      ? historyJobs(found, tools, scope)
      : view(
          'div',
          { class: 'empty' },
          view('strong', {}, 'No matching jobs'),
          view('div', { class: 'actions' }, view('button', { type: 'button', onclick: showAll }, 'Show all jobs'))
        ),
    isSearched ? unsearched(totals.history - history.length) : more(totals.history, history.length)
  ]
}
