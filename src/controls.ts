import { outcomeWords, wordsFor } from './action-words'
import { view, type Child, type View } from './dom'
import { isSame } from './offers'
import { notes } from './parts'
import type { Action, ActionState, Offer, Outcome } from './protocol'
import { MINUTE } from './time'

/** An older end is no longer news when the panel opens. */
const MAX_AGE = 10 * MINUTE
/** All of the strip's elements have an ID that starts so. */
const PREFIX = 'action-'
const STRIP_ID = `${PREFIX}strip`
const KEEP_ID = `${PREFIX}keep`

type Question = Offer & { consequences: string[]; askedAt: number }
/** Without an `id`, the worker has not answered yet. */
type Shown = Omit<ActionState, 'id'> & { id?: number }

export type Controls = ReturnType<typeof createControls>

type ControlOptions = {
  act: (action: Action) => Promise<ActionState | Outcome>
  state: (input?: { id?: number; seen?: number }) => Promise<ActionState | null>
  /** Something changed: read again now. */
  onSettled: () => void
  onChange: () => void
  /** Focused when the button that asked is gone. */
  fallbackId: () => string
  /** An answer this soon after the question is the end of a double press. */
  armMs: number
  /** An unanswered question is dropped. */
  questionMs: number
  pollMs: number
  /** Longer than the worker may take for any action. */
  giveUpMs: number
  /** How long a success is shown. */
  doneMs: number
}

/** The buttons, and the strip below the views that asks and tells how it went. Being apart from the rows,
 * nothing that a refresh moves can take its place under the pointer. */
export function createControls(options: ControlOptions) {
  const { act, state, onSettled, onChange, fallbackId } = options
  let question: Question | undefined
  let shown: Shown | undefined
  /** What its button would say now. */
  let consequencesNow: (() => string[]) | undefined
  let openerId = ''
  let focusedId = ''
  let returnsFocus = false
  let questionTimer: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let isStopped = false

  const isRunning = () => shown !== undefined && !shown.outcome

  /** The focus goes back to the button that asked once the strip has nothing more to wait for. */
  function leave(): void {
    if (document.activeElement?.id.startsWith(PREFIX))
      returnsFocus = true
  }

  function change(apply: () => void): void {
    leave()
    apply()
    onChange()
  }

  function dropQuestion(): void {
    clearTimeout(questionTimer)
    question = undefined
  }

  function ask(offer: Offer, consequences: () => string[], id: string): void {
    if (isRunning() || (question && isSame(question.action, offer.action)))
      return
    forget()
    dropQuestion()
    openerId = id
    consequencesNow = consequences
    question = { ...offer, consequences: consequences().filter(Boolean), askedAt: performance.now() }
    questionTimer = setTimeout(() => change(dropQuestion), options.questionMs)
    onChange()
    document.getElementById(KEEP_ID)?.focus()
  }

  /** Removes what is shown about an action that ended. */
  function forget(): void {
    clearTimeout(timer)
    if (shown?.id !== undefined)
      void state({ seen: shown.id }).catch(() => null)
    shown = undefined
  }

  function settle(outcome: Outcome): void {
    if (!shown)
      return
    clearTimeout(timer)
    const ended = { ...shown, outcome }
    change(() => {
      shown = ended
    })
    if (outcome.kind === 'done')
      timer = setTimeout(() => change(forget), options.doneMs)
    onSettled()
  }

  const unknown = (message?: string): Outcome => ({ kind: 'unknown', message, endedAt: Date.now() })

  function follow(next: ActionState): void {
    shown = next
    if (next.outcome)
      settle(next.outcome)
    else {
      clearTimeout(timer)
      timer = setTimeout(() => void check(next), options.pollMs)
    }
  }

  async function check(running: ActionState): Promise<void> {
    let next: ActionState | null = running
    try {
      next = await state({ id: running.id })
    } catch {
      // Asked again below, until it took too long.
    }
    if (isStopped || shown?.id !== running.id)
      return
    const passed = Date.now() - running.startedAt
    if (!next)
      settle(unknown('The plugin was started again meanwhile and cannot tell.'))
    else if (!next.outcome && passed > options.giveUpMs)
      settle(unknown())
    else
      follow(next)
  }

  const isArmed = () => question !== undefined && performance.now() - question.askedAt >= options.armMs

  async function confirm(): Promise<void> {
    if (!question || !isArmed())
      return
    const { action, target } = question
    const started: Shown = { action, target, startedAt: Date.now() }
    dropQuestion()
    shown = started
    onChange()
    document.getElementById(STRIP_ID)?.focus()
    let answer: ActionState | Outcome | null
    try {
      answer = await act(action)
    } catch {
      // It may have started all the same.
      answer = await state().catch(() => null)
      if (!answer || !isSame(answer.action, action) || answer.startedAt < started.startedAt)
        answer = unknown()
    }
    if (isStopped || shown !== started)
      return
    if ('kind' in answer)
      settle(answer)
    else {
      follow(answer)
      onChange()
    }
  }

  /** It is about what the panel shows, so it goes when that changes. */
  function withdraw({ action, target }: Question): void {
    leave()
    dropQuestion()
    shown = { action, target, startedAt: Date.now(), outcome: { kind: 'changed', endedAt: Date.now() } }
  }

  function dismiss(): void {
    change(dropQuestion)
  }

  function onKey(event?: Event): void {
    if (!question || (event as KeyboardEvent | undefined)?.key !== 'Escape')
      return
    event?.preventDefault()
    dismiss()
  }

  function questionView({ action, target, consequences }: Question): View {
    const { verb, task } = wordsFor(action, target)
    const isStopping = action.name === 'cancel' || (action.name === 'jobs' && !action.on)
    return view(
      'div',
      { key: 'question', role: 'dialog', 'aria-labelledby': `${PREFIX}title`, 'aria-describedby': `${PREFIX}text` },
      view('strong', { id: `${PREFIX}title` }, `${task}?`),
      view('div', { id: `${PREFIX}text` }, notes(consequences)),
      view(
        'div',
        { class: 'actions' },
        // "Cancel" next to "Cancel job" would not tell which is which.
        view('button', { id: KEEP_ID, type: 'button', onclick: () => isArmed() && dismiss() }, action.name === 'cancel' ? 'Keep job' : 'Cancel'),
        view(
          'button',
          { id: `${PREFIX}confirm`, type: 'button', class: `confirm ${isStopping ? 'danger' : ''}`, onclick: () => void confirm() },
          verb
        )
      )
    )
  }

  function endView({ tone, title, details }: ReturnType<typeof outcomeWords>): Child[] {
    return [
      view('strong', { class: `outcome ${tone}` }, title),
      notes(details.filter(Boolean))
    ]
  }

  return {
    /** Opens the question. Null when Takt does not offer the action. */
    button(offer: Offer | undefined, id: string, consequences: () => string[]): View | null {
      if (!offer)
        return null
      if (id === openerId)
        consequencesNow = consequences
      const { verb, task } = wordsFor(offer.action, offer.target)
      const isBusy = isRunning()
      return view(
        'button',
        {
          id,
          type: 'button',
          'aria-label': task.startsWith(verb) ? task : `${verb}: ${offer.target}`,
          'aria-haspopup': 'dialog',
          // Not `disabled`, which would drop the focus.
          'aria-disabled': isBusy ? 'true' : undefined,
          title: isBusy ? 'Another change is running' : undefined,
          onclick: () => ask(offer, consequences, id)
        },
        verb
      )
    },

    /** Before each draw. */
    update(offers: Offer[]): void {
      focusedId = document.activeElement?.id ?? ''
      if (!question)
        return
      const { action, target } = question
      if (!offers.some(offer => offer.target === target && isSame(offer.action, action)))
        withdraw(question)
    },

    /** After each draw. */
    restoreFocus(): void {
      // A cancelled job takes its button along.
      const isLost = focusedId !== '' && focusedId === openerId && document.activeElement?.id !== openerId
      if (!isLost && (!returnsFocus || question || isRunning()))
        return
      returnsFocus = false
      for (const id of [openerId, fallbackId()]) {
        const element = document.getElementById(id)
        element?.focus()
        if (element && document.activeElement === element)
          return
      }
    },

    dismiss,

    /** To be drawn after the buttons, which tell what a question would say now. */
    strip(): View {
      if (question && consequencesNow?.().filter(Boolean).join('\n') !== question.consequences.join('\n'))
        withdraw(question)
      const ended = shown?.outcome && outcomeWords(shown, shown.outcome)
      return view(
        'footer',
        { id: STRIP_ID, class: question || shown ? 'strip' : 'strip empty-strip', tabindex: -1 },
        // Always there, as a screen reader tells only what changes in it.
        view(
          'div',
          { key: 'status', role: 'status' },
          shown && !ended ? view('p', { class: 'doing' }, wordsFor(shown.action, shown.target).doing) : null,
          ended ? endView(ended) : null
        ),
        ended
          ? view('div', { class: 'actions' }, view('button', { id: `${PREFIX}close`, type: 'button', onclick: () => change(forget) }, 'Close'))
          : null,
        question ? questionView(question) : null
      )
    },

    /** An action may be running since before the panel was opened. */
    async start(): Promise<void> {
      document.addEventListener('keydown', onKey)
      const last = await state().catch(() => null)
      if (isStopped || shown || question || !last || (last.outcome && Date.now() - last.outcome.endedAt > MAX_AGE))
        return
      follow(last)
      onChange()
    },

    stop(): void {
      isStopped = true
      clearTimeout(timer)
      clearTimeout(questionTimer)
      document.removeEventListener('keydown', onKey)
    }
  }
}
