// What can be changed, decided from a reading of Takt alone. The panel shows these offers, and the
// worker runs only what its own newest reading still offers.
import type { Accounts, Action, Fleet, MachineSettings, Offer } from './protocol'

/** Starts with a letter or digit, so that takt can't take it for an option. */
export function safeId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9][\w.-]{0,99}$/i.test(value) ? value : undefined
}

/** People name machines more freely, such as "Sam's Mac". */
function safeName(value: unknown): string | undefined {
  return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} _.'’()-]{0,99}$/u.test(value) ? value : undefined
}

export function jobOffers(id: string | undefined, state: string | undefined, isShared: boolean, target: string): Offer[] | undefined {
  return id && (state === 'running' || state === 'queued')
    ? [{ action: { name: 'cancel', job: id, isRunning: state === 'running', isShared }, target }]
    : undefined
}

type MachineState = { name: unknown; isOnline: unknown; canWake: unknown; isBusy: boolean; settings: MachineSettings }

/** Takt leaves a field out for "no", but says whether a machine is online or the coordinator's either way. */
export function machineOffers({ name, isOnline, canWake, isBusy, settings }: MachineState): Offer[] | undefined {
  const machine = safeName(name)
  if (!machine)
    return undefined
  const { isCoordinator, isAdmin, hasPowerCommands: hasCommand, sleepBlock, jobs, autoSleep, interactive } = settings
  const canSleep = isCoordinator === false && !sleepBlock
  const actions: Action[] = []
  if (isOnline === false && canWake === true)
    actions.push({ name: 'wake', machine, hasCommand })
  // Takt refuses to put a machine to sleep while it runs a job.
  if (isOnline === true && canSleep && !isBusy)
    actions.push({ name: 'sleep', machine, hasCommand })
  if (isAdmin && jobs !== undefined)
    actions.push({ name: 'jobs', machine, on: !jobs, isBusy: jobs && isBusy })
  if (isAdmin && (autoSleep || (autoSleep === false && canSleep)))
    actions.push({ name: 'autoSleep', machine, on: !autoSleep })
  if (isAdmin && interactive !== undefined)
    actions.push({ name: 'interactive', machine, on: !interactive })
  return actions.length > 0 ? actions.map(action => ({ action, target: machine })) : undefined
}

type AccountState = {
  provider: unknown
  account: unknown
  canSwitch: unknown
  auto: unknown
  needsSignIn: unknown
  impact: string | undefined
  /** What to call the provider and the account. */
  providerName: string
  accountName: string
}

/** Only with the consequence in Takt's words, as it depends on how the accounts are set up. */
export function accountOffers(state: AccountState): Offer[] | undefined {
  const { canSwitch, auto, needsSignIn, impact, providerName, accountName } = state
  const provider = safeId(state.provider)
  const account = safeId(state.account)
  if (!provider || !impact)
    return undefined
  const offers: Offer[] = []
  if (account && canSwitch === true && needsSignIn !== true)
    offers.push({ action: { name: 'account', provider, account, impact }, target: accountName })
  if (typeof auto === 'boolean')
    offers.push({ action: { name: 'autoSwitch', provider, on: !auto, impact }, target: providerName })
  return offers.length > 0 ? offers : undefined
}

export function offersIn(data: Fleet | Accounts | null): Offer[] {
  if (!data)
    return []
  const entries = 'accounts' in data ? data.accounts : [...data.machines, ...data.running, ...data.queued, ...data.history]
  return entries.flatMap(({ offers }) => offers ?? [])
}

/** `other` may be anything. */
export function isSame(action: Action, other: unknown): boolean {
  if (typeof other !== 'object' || other === null)
    return false
  const fields = Object.entries(action)
  return (
    fields.length === Object.keys(other).length &&
    fields.every(([name, value]) => Object.hasOwn(other, name) && (other as Record<string, unknown>)[name] === value)
  )
}

/** Which of Takt's readings tells about it. */
export function viewOf({ name }: Action): 'fleet' | 'accounts' {
  return name === 'account' || name === 'autoSwitch' ? 'accounts' : 'fleet'
}
