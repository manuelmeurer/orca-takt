// Turns the end of a job's raw output into plain text for the panel.

/** Together at most 600 KB: Orca refuses answers above 1 MiB. */
const MAX_LINES = 200
const MAX_LINE = 1_000
// Window titles and links, which end with their own mark, then colors and cursor moves, then the rest.
// One cut off at the end loses what there is of it.
const ESCAPES = /\x1b[\]PX^_](?:[^\x07\x1b\r\n]*(?:\x07|\x1b\\|\x1b?$))?|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?|\x1b[ -/]*[0-~]?/g

/** Control characters that neither indent nor end a line. */
const CONTROLS = /[^\P{Cc}\t\r\n]/gu

/** Moves the cursor to the start of the line, as a carriage return does. */
const TO_LINE_START = /\x1b\[[01]?G/g

/** What a progress line showed: each carriage return starts it over. */
function states(line: string): string[] {
  return line.split('\r').filter(Boolean)
}

function lastState(line: string): string {
  return states(line).at(-1) ?? ''
}

function shorten(line: string): string {
  // Not between the two halves of an emoji.
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE).replace(/[\ud800-\udbff]$/, '')}…` : line
}

/** The first line of a cut log starts anywhere, also inside a character or an escape. */
function dropPartial(lines: string[]): string[] {
  const [first = '', ...rest] = lines
  if (rest.length > 0)
    return rest
  const last = lastState(first)
  return [states(first).length > 1 ? last : `…${last.slice(1 - MAX_LINE).replace(/^[\udc00-\udfff]/, '')}`]
}

/** `isCut` tells, and is told, whether earlier output is missing. */
export function logEnd(bytes: Uint8Array, isCut: boolean): { text: string; isCut: boolean } {
  const raw = new TextDecoder().decode(bytes)
  let lines = raw.replace(TO_LINE_START, '\r').replace(ESCAPES, '').replace(CONTROLS, '').split('\n')
  while (lines.length > 0 && !lines.at(-1)?.trim())
    lines.pop()
  if (isCut && lines.length > 0)
    lines = dropPartial(lines)
  const text = lines
    .slice(-MAX_LINES)
    .map(line => shorten(lastState(line)))
    .join('\n')
  return { text: text.trim() ? text : '', isCut: isCut || lines.length > MAX_LINES }
}
