import { duration, join, memory } from './format'
import type { Account, Action, ActionState, Job, Machine, Outcome } from './protocol'

type Words = {
  /** On the buttons. */
  verb: string
  /** With its target, as in "Cancel Unit tests". */
  task: string
  doing: string
  done: string
  notDone: string
}

function turning(what: string, on: boolean): Words {
  const state = on ? 'on' : 'off'
  return {
    verb: `Turn ${state}`,
    task: `Turn ${state} ${what}`,
    doing: `Turning ${state} ${what}…`,
    done: `Turned ${state} ${what}`,
    notDone: `Could not turn ${state} ${what}`
  }
}

export function wordsFor(action: Action, target: string): Words {
  switch (action.name) {
    case 'cancel':
      return {
        verb: 'Cancel job',
        task: `Cancel ${target}`,
        doing: `Cancelling ${target}…`,
        done: `Cancelled ${target}`,
        notDone: `Could not cancel ${target}`
      }
    case 'wake':
      return {
        verb: 'Wake',
        task: `Wake ${target}`,
        doing: `Waking ${target}… This can take a few minutes.`,
        done: `${target} is awake`,
        notDone: `Could not wake ${target}`
      }
    case 'sleep':
      return {
        verb: 'Put to sleep',
        task: `Put ${target} to sleep`,
        doing: `Putting ${target} to sleep…`,
        done: `${target} is going to sleep`,
        notDone: `Could not put ${target} to sleep`
      }
    case 'jobs':
      return turning(`jobs on ${target}`, action.on)
    case 'autoSleep':
      return turning(`automatic sleep for ${target}`, action.on)
    case 'interactive':
      return turning(`Interactive mode on ${target}`, action.on)
    case 'account':
      return {
        verb: 'Switch to this account',
        task: `Switch to ${target}`,
        doing: `Switching to ${target}…`,
        done: `Switched to ${target}`,
        notDone: `Could not switch to ${target}`
      }
    case 'autoSwitch':
      return turning(`automatic switching for ${target}`, action.on)
  }
}

export function cancelConsequences({ machine, project, requestedBy }: Job, { job: id, isRunning, isShared }: Extract<Action, { name: 'cancel' }>): string[] {
  return [
    join(project, requestedBy && `requested by ${requestedBy}`, id),
    isRunning
      ? `It is stopped${machine ? ` on ${machine}` : ''} and does not start again by itself. What it did so far may be lost.`
      : 'It leaves the queue and never runs.',
    isShared ? 'Another job shares its run. Takt then runs that one on its own.' : ''
  ]
}

/** Jobs is the only setting that stops something. */
export function machineConsequences(action: Action, { settings, badge }: Machine): string[] {
  const { isCoordinator, isAdmin, hasPowerCommands, sleepAfter, keepCores, keepMemory } = settings
  switch (action.name) {
    case 'wake':
      return [
        hasPowerCommands
          ? 'Takt runs the wake command that is set for it, which may start a machine you pay for.'
          : 'Takt sends it a signal over the network and waits until it answers.'
      ]
    case 'sleep':
      return [
        hasPowerCommands ? 'Takt runs the sleep command that is set for it.' : 'Everything on it pauses, also what Takt did not start.',
        'It takes no jobs until it is awake again. Takt may wake it when a queued job needs it.',
        // Takt does not say which machine this is, unless it is the coordinator's, which never sleeps.
        isAdmin ? '' : 'If it is the computer you are using now, that goes to sleep.'
      ]
    case 'jobs':
      if (action.on)
        return ['Takt runs jobs there again.', badge?.toLowerCase() === 'draining' ? 'This also ends its draining.' : '']
      return [
        action.isBusy
          ? 'The jobs running there are stopped now. They go back to the queue and start over, on another machine if one fits.'
          : 'Nothing runs there now. New jobs go to other machines, or wait if none fits.',
        isCoordinator && isAdmin ? 'Orca runs on this machine. Takt still manages the other machines from it.' : ''
      ]
    case 'autoSleep':
      return action.on
        ? [
            `Takt puts it to sleep after ${sleepAfter ? duration(sleepAfter * 1_000) : 'a while'} without jobs, and wakes it when a job needs it.`,
            'If its last job ended longer ago than that, it goes to sleep at once.',
            hasPowerCommands ? '' : 'Everything on it then pauses, also what Takt did not start.'
          ]
        : ['Takt no longer puts it to sleep by itself.']
    case 'interactive': {
      const kept = [keepCores && `${keepCores} ${keepCores === 1 ? 'core' : 'cores'}`, keepMemory && `${memory(keepMemory)} of memory`]
      return action.on
        ? [
            `Takt keeps ${kept.filter(Boolean).join(' and ') || 'some cores and memory'} free for the person using it.`,
            'Its jobs get the lowest priority, also those already running.'
          ]
        : ['Jobs there may use the whole machine, at normal priority, also those already running.']
    }
    default:
      return []
  }
}

/** With Takt's own words on what a switch does. */
export function accountConsequences(action: Action, accounts: Account[]): string[] {
  if (action.name === 'account') {
    const isAuto = accounts.some(({ offers }) =>
      offers?.some(({ action: other }) => other.name === 'autoSwitch' && other.provider === action.provider && !other.on)
    )
    return [action.impact, isAuto ? 'Automatic switching is on, so Takt may select another one later, or at once if this one is used up.' : '']
  }
  if (action.name !== 'autoSwitch')
    return []
  return action.on
    ? ['When the selected account is used up, Takt selects another one of this provider. That can happen at once.', action.impact]
    : ['Takt keeps the selected account, also when it is used up.']
}

const NOT_TRIED = 'Nothing was changed.'

/** How it ended, and what to make of it. */
export function outcomeWords({ action, target }: Pick<ActionState, 'action' | 'target'>, { kind, message }: Outcome) {
  const { task, done, notDone } = wordsFor(action, target)
  switch (kind) {
    case 'done':
      return { tone: 'good', title: done, details: [] }
    case 'ended':
      return { tone: 'neutral', title: `${target} had already ended`, details: [message ? `Takt lists it as ${message}.` : ''] }
    case 'changed':
      return { tone: 'warning', title: notDone, details: ['This is no longer possible, or no longer what you were asked about.', NOT_TRIED] }
    case 'unread':
      return { tone: 'warning', title: notDone, details: ['Takt could not be read just before.', message ?? '', NOT_TRIED] }
    case 'busy':
      return { tone: 'warning', title: notDone, details: ['Another change is still running.', NOT_TRIED] }
    case 'refused':
      return { tone: 'danger', title: notDone, details: [message ?? 'Takt did not say why.'] }
    case 'unknown':
      return {
        tone: 'warning',
        title: `Not clear whether this worked: ${task}`,
        details: [message ?? 'Takt gave no answer in time.', 'It may have happened, or still happen. Check before you try again.']
      }
  }
}
