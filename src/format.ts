export function join(...parts: (string | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ')
}

export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1)
    return 'just now'
  if (minutes < 60)
    return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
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
