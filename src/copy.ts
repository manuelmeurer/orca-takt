export type Copier = {
  /** `name` tells which button was pressed. */
  copy(name: string, text: string): void
  /** How the last copy went, for a moment. */
  result(name: string): 'copied' | 'failed' | undefined
}

/** Orca denies panels navigator.clipboard, but not this, as long as a press is being handled. */
function copyText(text: string): boolean {
  let isTaken = false
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault()
    event.clipboardData?.setData('text/plain', text)
    isTaken = event.clipboardData !== null
  }
  document.addEventListener('copy', onCopy)
  try {
    return document.execCommand('copy') && isTaken
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', onCopy)
  }
}

export function createCopier({ noticeMs, onChange }: { noticeMs: number; onChange: () => void }): Copier {
  let last: { name: string; result: 'copied' | 'failed' } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    copy(name, text) {
      last = { name, result: copyText(text) ? 'copied' : 'failed' }
      clearTimeout(timer)
      timer = setTimeout(() => {
        last = undefined
        onChange()
      }, noticeMs)
      onChange()
    },
    result: name => (last?.name === name ? last.result : undefined)
  }
}
