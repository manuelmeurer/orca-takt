import { view, type Child, type View } from './dom'
import { join, percent } from './format'
import { emptyState, more, note, tone } from './parts'
import type { Account, Accounts, Meter } from './protocol'

const NEARLY_USED_UP = 90
/** How many colors src/panel.css has for providers. */
const PROVIDER_COLORS = 5

/** Takt joins all resets with the limits: "Resets A · Opus 72.0% · Resets B". One line each, B named after its limit. */
function resets({ tooltip, markers }: Meter): string[] {
  const lines: string[] = []
  let limit: string | undefined
  for (const part of tooltip?.split(' · ') ?? []) {
    const name = part.replace(/ [\d.]+%$/, '')
    if (markers.some(marker => marker.name === name)) {
      limit = name
      continue
    }
    lines.push(limit ? `${limit}: ${part}` : part)
    limit = undefined
  }
  return lines
}

function usage(meter: Meter): View {
  const { name, used, hint, markers } = meter
  const dates = resets(meter)
  const limits = markers.map(marker => `${marker.name} ${percent(marker.used)}`)
  const reading = used === null ? 'no reading' : percent(used)
  return view(
    'div',
    { class: `usage ${used !== null && used >= NEARLY_USED_UP ? 'high' : ''}` },
    view('span', { class: 'label', title: name }, name),
    view(
      'span',
      {
        class: 'bar',
        role: 'meter',
        'aria-label': name,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': used ?? undefined,
        'aria-valuetext': join(reading, hint, ...limits, ...dates)
      },
      view('i', { class: 'used', style: `width:${used ?? 0}%` }),
      ...markers.map((marker, index) =>
        view('em', { title: limits[index], style: `left:${marker.used}%` })
      )
    ),
    view('span', { class: 'number' }, used === null ? '–' : reading),
    view('span', { class: 'number time', title: hint }, hint ?? ''),
    limits.length > 0 ? note(join(...limits), 'limits') : null,
    dates.map((date, index) => view('p', { key: `${index}`, class: 'reset' }, date))
  )
}

function accountSection(account: Account, color: number): View {
  const { key, title, subtitle, badge, warning, detail, hint, meters } = account
  return view(
    'section',
    { key, class: 'account', 'data-color': color, 'aria-label': join(title, subtitle) },
    view(
      'details',
      {},
      view(
        'summary',
        { title: 'Show when each limit resets' },
        view('span', { class: 'mark', 'aria-hidden': 'true' }, title.charAt(0).toUpperCase()),
        view('span', { class: 'who' }, view('b', { title }, title), note(subtitle)),
        badge ? view('span', { class: `badge ${tone(badge)}` }, badge) : null
      )
    ),
    note(warning, 'warning-text'),
    note(join(detail, hint)),
    ...meters.map(usage),
    meters.length === 0 ? note('No usage reading') : null
  )
}

export function accountsView({ accounts, summary, empty, total }: Accounts): Child[] {
  if (accounts.length === 0)
    return [
      emptyState(
        'No account usage yet',
        empty ?? 'Run takt accounts in a terminal to check your accounts.'
      )
    ]
  const providers = [...new Set(accounts.map(({ provider, title }) => provider ?? title))].sort()
  return [
    view('div', { class: 'totals' }, note(summary)),
    accounts.map(account =>
      accountSection(account, providers.indexOf(account.provider ?? account.title) % PROVIDER_COLORS)
    ),
    more(total, accounts.length)
  ]
}
