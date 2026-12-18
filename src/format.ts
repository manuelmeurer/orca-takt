import { MINUTE } from './time'

export function join(...parts: (string | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ')
}

/** Null within the first minute, also when the clock was set back since. */
function age(at: number, now: number): string | null {
  const minutes = Math.floor((now - at) / MINUTE)
  if (minutes < 1)
    return null
  if (minutes < 60)
    return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

export function ago(at: number, now = Date.now()): string {
  const passed = age(at, now)
  return passed ? `${passed} ago` : 'just now'
}

/** How long something has been going on. */
export function since(at: number, now = Date.now()): string {
  return age(at, now) ?? 'under 1m'
}

/** As Takt words it, without a zero at the end: 12m, 2h 05m, 3d 2h, 3d. */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / MINUTE)
  const hours = Math.floor(minutes / 60)
  const [large, small] =
    hours >= 24
      ? [`${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`]
      : hours > 0
        ? [`${hours}h`, minutes % 60 && `${String(minutes % 60).padStart(2, '0')}m`]
        : [`${minutes}m`, 0]
  return small ? `${large} ${small}` : large
}

/** A reading from the future has no age to name: the clock was set back since. */
export function oldData(fetchedAt: number): string {
  return fetchedAt > Date.now() ? 'Old data' : `Old data, from ${ago(fetchedAt)}`
}

/** Megabytes as Takt words them: 512M, 4G, 23.5G. */
export function memory(megabytes: number): string {
  if (megabytes < 1_024)
    return `${Math.round(megabytes)}M`
  return `${Math.round((megabytes / 1_024) * 10) / 10}G`
}

export function percent(value: number): string {
  return `${Math.round(value)}%`
}
