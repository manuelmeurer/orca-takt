import { accountConsequences } from './action-words'
import type { Controls } from './controls'
import { view, type Child, type View } from './dom'
import { usedUpIn, windowLength } from './forecast'
import { duration, join, percent } from './format'
import { limitsOf, NEARLY_USED_UP, tooltipLines, type Limit } from './limits'
import { buttonRow, emptyState, more, note, settingRow, tone } from './parts'
import type { Account, Accounts, Meter, Snapshot } from './protocol'
import { MINUTE } from './time'

/** An older reading's time left is no longer right. */
const MAX_AGE = 30_000
/** How many colors src/panel.css has for providers. */
const PROVIDER_COLORS = 5

/** Rounded down, so that it never names a time after the reset. */
function roughly(ms: number): string {
  if (ms < 5 * MINUTE)
    return 'in a few minutes'
  const step = ms < 60 * MINUTE ? 5 : ms < 600 * MINUTE ? 10 : 60
  return `in about ${duration(Math.floor(ms / (step * MINUTE)) * step * MINUTE)}`
}

function forecasts(provider: string | undefined, limits: Limit[]): string[] {
  return limits.flatMap(({ name, model, used, resetsIn }) => {
    const length = windowLength(provider, name)
    const left =
      length === undefined || used === null || resetsIn === undefined ? undefined : usedUpIn(used, resetsIn, length)
    if (left === undefined)
      return []
    return `${model ? `${model}: at` : 'At'} this pace, used up ${roughly(left)}, before it resets`
  })
}

function usage(meter: Meter, provider: string | undefined, isCurrent: boolean): View {
  const { name, used, hint, markers } = meter
  const dates = tooltipLines(meter).map(({ model, text }) => (model ? `${model}: ${text}` : text))
  const warnings = isCurrent ? forecasts(provider, limitsOf(meter)) : []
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
        'aria-valuetext': join(reading, hint, ...limits, ...warnings, ...dates)
      },
      view('i', { class: 'used', style: `width:${used ?? 0}%` }),
      ...markers.map((marker, index) =>
        view('em', { title: limits[index], style: `left:${marker.used}%` })
      )
    ),
    view('span', { class: 'number' }, used === null ? '–' : reading),
    view('span', { class: 'number time', title: hint }, hint ?? ''),
    limits.length > 0 ? note(join(...limits), 'limits') : null,
    warnings.map((warning, index) => view('p', { key: `${index}`, class: 'forecast' }, warning)),
    dates.map((date, index) => view('p', { key: `${index}`, class: 'reset' }, date))
  )
}

function accountActions({ key, offers }: Account, accounts: Account[], controls: Controls): Child[] {
  return (offers ?? []).map(offer => {
    const { action } = offer
    const button = controls.button(offer, `account-${key}-${action.name}`, () => accountConsequences(action, accounts))
    return action.name === 'autoSwitch'
      ? view(
          'ul',
          { key: action.name, class: 'settings' },
          settingRow(`Automatic switching, ${offer.target}`, action.on ? 'off' : 'on', button)
        )
      : buttonRow(button, action.name)
  })
}

function accountSection(account: Account, accounts: Account[], color: number, isFresh: boolean, controls: Controls): View {
  const { key, provider, title, subtitle, badge, warning, detail, hint, meters } = account
  // Takt names the age or the fault of a reading that is not current.
  const isCurrent = isFresh && !detail && !warning
  return view(
    'section',
    { key, class: 'account', 'data-color': color, 'aria-label': join(title, subtitle) },
    view(
      'details',
      {},
      view(
        'summary',
        { title: 'Show when each limit resets, and what you can change' },
        view('span', { class: 'mark', 'aria-hidden': 'true' }, title.charAt(0).toUpperCase()),
        view('span', { class: 'who' }, view('b', { title }, title), note(subtitle)),
        badge ? view('span', { class: `badge ${tone(badge)}` }, badge) : null
      ),
      accountActions(account, accounts, controls)
    ),
    note(warning, 'warning-text'),
    note(join(detail, hint)),
    ...meters.map(meter => usage(meter, provider, isCurrent)),
    meters.length === 0 ? note('No usage reading') : null
  )
}

export function accountsView(
  { accounts, summary, empty, total }: Accounts,
  { problem, fetchedAt }: Pick<Snapshot<Accounts>, 'problem' | 'fetchedAt'>,
  controls: Controls
): Child[] {
  if (accounts.length === 0)
    return [
      emptyState(
        'No account usage yet',
        empty ?? 'Run takt accounts in a terminal to check your accounts.'
      )
    ]
  const age = Date.now() - (fetchedAt ?? 0)
  const isFresh = !problem && age >= 0 && age <= MAX_AGE
  const providers = [...new Set(accounts.map(({ provider, title }) => provider ?? title))].sort()
  return [
    view('div', { class: 'totals' }, note(summary)),
    accounts.map(account =>
      accountSection(
        account,
        accounts,
        providers.indexOf(account.provider ?? account.title) % PROVIDER_COLORS,
        isFresh,
        controls
      )
    ),
    more(total, accounts.length)
  ]
}
