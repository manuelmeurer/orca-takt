import type { Meter } from './protocol'
import { DAY, HOUR, MINUTE } from './time'

/** Percent from which on a limit counts as nearly used up. */
export const NEARLY_USED_UP = 90
/** It counts as that until it falls below this, so that one around the threshold is not told of again and again. */
export const NO_LONGER_NEARLY = 85

/** What a meter holds: the account's own limit, and those of single models in the same window. */
export type Limit = {
  name: string
  model?: string
  used: number | null
  /** As Takt words it: "Resets Fri 18 Dec 17:03 CET". */
  reset?: string
  /** Time left until then in ms, at most a minute too short, or an hour if it is more than a day. */
  resetsIn?: number
  /** The reset has passed, so `used` is from before it. */
  isDue: boolean
}

/** Takt joins all resets with the limits: "Resets A · Opus 72.0% · Resets B · Updated 1m ago". B is for Opus. */
export function tooltipLines({ tooltip, markers }: Meter): { model?: string; text: string }[] {
  const lines: { model?: string; text: string }[] = []
  let model: string | undefined
  for (const text of tooltip?.split(' · ') ?? []) {
    const name = text.replace(/ [\d.]+%$/, '')
    if (markers.some(marker => marker.name === name)) {
      model = name
      continue
    }
    lines.push(model !== undefined && text.startsWith('Resets ') ? { model, text } : { text })
    model = undefined
  }
  return lines
}

/** Reads Takt's "3d 2h", "2h 05m", "12m" and "<1m", which need no clock or time zone, unlike the date. */
export function timeLeft(hint: string | undefined): number | undefined {
  if (hint === '<1m')
    return 0
  const [, days, dayHours, hours, hourMinutes, minutes] =
    /^(?:(\d+)d (\d+)h|(\d+)h (\d+)m|(\d+)m)$/.exec(hint ?? '') ?? []
  if (days !== undefined)
    return Number(days) * DAY + Number(dayHours) * HOUR
  if (hours !== undefined)
    return Number(hours) * HOUR + Number(hourMinutes) * MINUTE
  return minutes === undefined ? undefined : Number(minutes) * MINUTE
}

export function limitsOf(meter: Meter): Limit[] {
  const { name, used, hint, markers } = meter
  const resets = tooltipLines(meter).filter(({ text }) => text.startsWith('Resets '))
  const reset = resets.find(({ model }) => model === undefined)?.text
  const isDue = hint === 'Due'
  const resetsIn = timeLeft(hint)
  return [
    { name, used, reset, resetsIn, isDue },
    ...markers.map(marker => {
      const own = resets.find(({ model }) => model === marker.name)?.text
      // Takt gives the time left only for the account's own limit.
      const isSame = own !== undefined && own === reset
      return {
        name,
        model: marker.name,
        used: marker.used,
        reset: own,
        resetsIn: isSame ? resetsIn : undefined,
        isDue: isSame && isDue
      }
    })
  ]
}
