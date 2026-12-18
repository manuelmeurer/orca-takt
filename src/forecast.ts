// When a limit runs out at the average pace since its window began.
import { DAY, HOUR } from './time'

const SESSION = 5 * HOUR
const WEEK = 7 * DAY

/**
 * Windows whose length is sure. Takt names a Codex or Antigravity window "Session" whenever it is
 * none of the lengths it knows, so only Claude's is sure to have five hours.
 */
const WINDOWS: Record<string, Record<string, number>> = {
  claude: { Session: SESSION, Weekly: WEEK },
  codex: { Weekly: WEEK },
  agy: { Weekly: WEEK }
}

/** Before this share of the window has passed, a short burst would pass for the pace. */
const MIN_SHARE = 0.1

export function windowLength(provider: string | undefined, name: string): number | undefined {
  return WINDOWS[provider ?? '']?.[name]
}

/**
 * Ms until the limit is used up, if that is before it resets. Takt rounds `resetsIn` down, which
 * makes the pace slower and the reset sooner: in doubt there is no forecast.
 */
export function usedUpIn(used: number, resetsIn: number, length: number): number | undefined {
  const passed = length - resetsIn
  if (!(used > 0 && used < 100 && resetsIn > 0 && passed >= length * MIN_SHARE))
    return undefined
  const left = ((100 - used) / used) * passed
  return left < resetsIn ? left : undefined
}
