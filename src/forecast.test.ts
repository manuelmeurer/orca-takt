import { assert, test } from 'orca/testing'
import { accountsView } from './accounts-view'
import type { Controls } from './controls'
import { demoAccounts } from './demo-data'
import type { Child } from './dom'
import { usedUpIn, windowLength } from './forecast'
import { duration } from './format'
import { limitsOf, timeLeft } from './limits'
import { parseAccounts } from './parse'
import { DAY, HOUR, MINUTE } from './time'

test('forecasts at the average pace, only before the reset', () => {
  // 60% in 3 of 5 hours: the rest lasts 2 more, which is when it resets.
  assert.equal(usedUpIn(60, 2 * HOUR, 5 * HOUR), undefined)
  assert.equal(usedUpIn(75, 2 * HOUR, 5 * HOUR), HOUR)
  assert.equal(usedUpIn(59, 2 * HOUR, 5 * HOUR), undefined)
})

test('forecasts nothing without a pace or a sure reset', () => {
  assert.equal(usedUpIn(9, 5 * HOUR - 29 * MINUTE, 5 * HOUR), undefined)
  assert.ok(usedUpIn(11, 5 * HOUR - 30 * MINUTE, 5 * HOUR))
  for (const used of [0, 100, 120, NaN])
    assert.equal(usedUpIn(used, HOUR, 5 * HOUR), undefined)
  for (const left of [0, -HOUR, 6 * HOUR, NaN])
    assert.equal(usedUpIn(90, left, 5 * HOUR), undefined)
})

test('knows only windows whose length is sure', () => {
  assert.equal(windowLength('claude', 'Session'), 5 * HOUR)
  assert.equal(windowLength('codex', 'Weekly'), 7 * DAY)
  for (const [provider, name] of [['codex', 'Session'], ['claude', 'Monthly'], ['other', 'Weekly'], [undefined, 'Weekly']] as const)
    assert.equal(windowLength(provider, name), undefined)
})

test('reads how Takt words the time left, and nothing else', () => {
  assert.equal(timeLeft('3d 2h'), 3 * DAY + 2 * HOUR)
  assert.equal(timeLeft('2h 05m'), 2 * HOUR + 5 * MINUTE)
  assert.equal(timeLeft('22m'), 22 * MINUTE)
  assert.equal(timeLeft('<1m'), 0)
  for (const hint of [undefined, '', 'Due', '3 days', 'in 2h 05m', '2h', '1w 2d', '-3d 2h'])
    assert.equal(timeLeft(hint), undefined, hint)
})

test('words durations without a zero at the end', () => {
  const words = [0, 12 * MINUTE, 2 * HOUR, 2 * HOUR + 5 * MINUTE, 3 * DAY, 3 * DAY + 2 * HOUR].map(duration)
  assert.deepEqual(words, ['0m', '12m', '2h', '2h 05m', '3d', '3d 2h'])
})

const reset = 'Resets Mon 21 Dec 17:49 CET'

test("knows a model's time left only if it resets with the account's limit", () => {
  const meter = (tooltip: string) =>
    limitsOf({ name: 'Weekly', used: 42, hint: '3d 2h', tooltip, markers: [{ name: 'Opus', used: 72 }] })[1]
  assert.equal(meter(`${reset} · Opus 72.0% · ${reset} · Updated 1m ago`)?.resetsIn, 3 * DAY + 2 * HOUR)
  assert.equal(meter(`${reset} · Opus 72.0% · Resets Tue 22 Dec 09:00 CET`)?.resetsIn, undefined)
  assert.equal(meter(`${reset} · Opus 72.0% · Updated 1m ago`)?.resetsIn, undefined)
  assert.equal(meter('Opus 72.0%')?.resetsIn, undefined)
})

function texts(children: Child[]): string[] {
  return children.flatMap(child => {
    if (!child)
      return []
    if (Array.isArray(child))
      return texts(child)
    return typeof child.content === 'string' ? [child.content] : texts(child.content)
  })
}

const one = (provider: string, meters: object[], extra = {}) => ({
  rows: [{ title: 'Claude Code', provider, account: 'work', meters, ...extra }]
})

function forecasts(json: object, snapshot: Partial<Parameters<typeof accountsView>[1]> = {}): string[] {
  const data = parseAccounts(json)
  assert.ok(data)
  const controls = { button: () => null } as unknown as Controls
  const children = accountsView(data, { problem: null, fetchedAt: Date.now(), ...snapshot }, controls)
  return texts(children).filter(text => text.includes('this pace'))
}

const weekly = { name: 'Weekly', used: 80, hint: '3d 2h', tooltip: reset }

test('the Accounts tab says when a limit runs out', () => {
  assert.deepEqual(forecasts(demoAccounts), [
    'At this pace, used up in about 1h 10m, before it resets',
    'At this pace, used up in about 5d 3h, before it resets'
  ])
  assert.deepEqual(forecasts(one('claude', [weekly])), ['At this pace, used up in about 23h, before it resets'])
  const nearly = { name: 'Session', used: 99, hint: '22m' }
  assert.deepEqual(forecasts(one('claude', [nearly])), ['At this pace, used up in a few minutes, before it resets'])
  const model = { ...weekly, used: 10, tooltip: `${reset} · Opus 72.0% · ${reset}`, markers: [{ name: 'Opus', used: 72 }] }
  assert.deepEqual(forecasts(one('claude', [model])), ['Opus: at this pace, used up in about 1d 12h, before it resets'])
})

test('the Accounts tab forecasts nothing from an old or unclear reading', () => {
  const json = one('claude', [weekly])
  assert.deepEqual(forecasts(json, { fetchedAt: Date.now() - 60_000 }), [])
  assert.deepEqual(forecasts(json, { fetchedAt: Date.now() + 60_000 }), [])
  assert.deepEqual(forecasts(json, { fetchedAt: null }), [])
  assert.deepEqual(forecasts(json, { problem: { kind: 'timeout' } }), [])
  assert.deepEqual(forecasts(one('claude', [weekly], { detail: 'Updated 12m ago' })), [])
  assert.deepEqual(forecasts(one('claude', [weekly], { warning: 'Last known limits' })), [])
  assert.deepEqual(forecasts(one('claude', [{ ...weekly, hint: 'Due' }])), [])
  assert.deepEqual(forecasts(one('claude', [{ ...weekly, hint: 'on Monday' }])), [])
  assert.deepEqual(forecasts(one('claude', [{ ...weekly, used: 100 }])), [])
  assert.deepEqual(forecasts(one('codex', [{ ...weekly, name: 'Session', hint: '2h 05m' }])), [])
})
