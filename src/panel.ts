import { accountsView } from './accounts-view'
import { createCopier } from './copy'
import { draw, view, type Child, type View } from './dom'
import { fleetView } from './fleet-view'
import { createLogs } from './logs'
import { polled } from './parts'
import { createPoll, type Poll } from './poll'

export const DEFAULTS = {
  fleetMs: 2_000,
  accountsMs: 10_000,
  tickMs: 250,
  /** As often as the worker reads the fleet by itself. */
  hiddenMs: 15_000,
  graceMs: 500,
  /** Longer than the worker gives Takt. */
  timeoutMs: 15_000,
  /** How long the panel says that a copy worked. */
  noticeMs: 2_500
}
const STORED_VIEW = 'view'
const TABS = [
  { name: 'fleet', label: 'Fleet' },
  { name: 'accounts', label: 'Accounts' }
] as const
type Name = (typeof TABS)[number]['name']

function storedView(): Name {
  return localStorage.getItem(STORED_VIEW) === 'accounts' ? 'accounts' : 'fleet'
}

function liveDot({ snapshot, old }: Poll<unknown>): View {
  const [tone, label] = snapshot.problem
    ? [snapshot.data ? 'warning' : 'danger', 'Takt cannot be read']
    : old
      ? ['warning', 'Waiting for new data']
      : snapshot.data
        ? ['good', 'Live']
        : ['neutral', 'Asking Takt']
  return view('span', { class: `dot ${tone}`, role: 'img', 'aria-label': label, title: label })
}

/** Orca closes the page when the panel is hidden, and loads it again when it is shown. */
export function start(overrides: Partial<typeof DEFAULTS> = {}): { stop(): void } {
  const { fleetMs, accountsMs, hiddenMs, tickMs, graceMs, timeoutMs, noticeMs } = { ...DEFAULTS, ...overrides }
  let selected = storedView()
  let isStopped = false

  const shared = {
    hiddenMs,
    graceMs,
    isHidden: () => document.hidden,
    onChange: render
  }
  const fleet = createPoll({
    ...shared,
    everyMs: fleetMs,
    request: cached => orca.plugin.request('fleet', { cached }, { timeoutMs }),
    isSelected: () => selected === 'fleet'
  })
  const accounts = createPoll({
    ...shared,
    everyMs: accountsMs,
    request: cached => orca.plugin.request('accounts', { cached }, { timeoutMs }),
    isSelected: () => selected === 'accounts'
  })

  const tools = {
    logs: createLogs({
      request: id => orca.plugin.request('log', { id }, { timeoutMs }),
      onChange: render
    }),
    copier: createCopier({ noticeMs, onChange: render }),
    redraw: render
  }

  function tick(): void {
    void fleet.tick()
    void accounts.tick()
  }

  function select(name: Name): void {
    selected = name
    localStorage.setItem(STORED_VIEW, name)
    render()
    tick()
  }

  function onTabKey(event: Event): void {
    const { key } = event as KeyboardEvent
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key))
      return
    event.preventDefault()
    const toFirst = key === 'Home' || (key !== 'End' && selected === 'accounts')
    select(toFirst ? 'fleet' : 'accounts')
    document.getElementById(`${selected}-tab`)?.focus()
  }

  function tabPanel(name: Name, content: Child[]): View {
    const props = { id: name, role: 'tabpanel', 'aria-labelledby': `${name}-tab`, hidden: selected !== name }
    return view('main', props, ...content)
  }

  function render(): void {
    // A request may still be answered after the end.
    if (isStopped)
      return
    const tabs = TABS.map(({ name, label }) =>
      view(
        'button',
        {
          id: `${name}-tab`,
          type: 'button',
          role: 'tab',
          'aria-selected': String(selected === name),
          'aria-controls': name,
          tabindex: selected === name ? 0 : -1,
          onclick: () => select(name),
          onkeydown: onTabKey
        },
        label
      )
    )
    draw(document.body, [
      view(
        'header',
        { class: 'top' },
        view('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Takt views' }, ...tabs),
        liveDot(selected === 'fleet' ? fleet : accounts)
      ),
      tabPanel('fleet', polled(fleet, data => fleetView(data, tools))),
      tabPanel('accounts', polled(accounts, accountsView))
    ])
  }

  document.addEventListener('visibilitychange', tick)
  render()
  void fleet.prime()
  void accounts.prime()
  tick()
  const timer = setInterval(tick, tickMs)

  return {
    stop() {
      isStopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }
}
