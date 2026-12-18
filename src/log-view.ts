import type { Controls } from './controls'
import type { Copier } from './copy'
import { view, type Child, type View } from './dom'
import type { Logs } from './logs'
import { note, problemTitle } from './parts'
import type { LogAnswer, LoggedJob } from './protocol'

export type Tools = { logs: Logs; copier: Copier; controls: Controls; redraw: () => void }

function status(text: string, className = 'note'): View {
  return view('p', { class: className, role: 'status' }, text)
}

function content(log: LogAnswer | null): Child[] {
  if (!log)
    return [status('Loading the log…')]
  if (log.problem) {
    const { kind, message } = log.problem
    return kind === 'gone'
      ? [status('This log is gone: Takt no longer lists this job.', 'warning-text')]
      : [
          status(`Could not load the log. ${problemTitle(kind)}.`, 'warning-text'),
          note(message),
          note('Close this row and open it again to retry.')
        ]
  }
  if (log.text)
    return [view('pre', {}, log.text)]
  // Takt answers the same for a log file that is missing.
  return [
    status(
      log.isCut
        ? 'The end of this log is blank.'
        : 'This log is empty. The job printed nothing, or Takt no longer has its log.'
    )
  ]
}

/** The end of the log and what to copy. `elementId` lets a newer failure's log take over the focus. */
export function logView({ id, title }: LoggedJob, elementId: string, { logs, copier }: Tools): View | null {
  if (!id)
    return null
  const log = logs.read(id)
  const text = log && !log.problem ? log.text : ''
  const names = { log: `log ${id}`, id: `id ${id}` }
  const result = copier.result(names.log) ?? copier.result(names.id)
  return view(
    'div',
    { class: 'log' },
    log && !log.problem && log.isCut ? note('Earlier lines are left out.') : null,
    view(
      'div',
      { key: id, id: elementId, class: 'output', role: 'region', tabindex: 0, 'aria-label': `End of the log of ${title}` },
      ...content(log)
    ),
    view(
      'div',
      { class: 'actions' },
      view(
        'button',
        {
          type: 'button',
          // Not `disabled`, which would drop the focus while a newer log loads.
          'aria-disabled': text ? undefined : 'true',
          onclick: () => {
            if (text)
              copier.copy(names.log, text)
          }
        },
        'Copy log'
      ),
      view('button', { type: 'button', onclick: () => copier.copy(names.id, id) }, 'Copy job ID'),
      view(
        'span',
        { class: `result ${result === 'failed' ? 'danger' : 'good'}`, role: 'status' },
        result === 'copied' ? 'Copied' : result === 'failed' ? 'Could not copy' : ''
      )
    )
  )
}
