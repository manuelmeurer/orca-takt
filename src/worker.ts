import type { OrcaWorkerApi } from 'orca/worker'
import { createActions } from './actions'
import { errorMessage } from './error-message'
import { createNotifier } from './notify'
import { createProjectReader } from './focused-project'
import { openPanel } from './open-panel'
import type { Accounts, Fleet, Problem, Snapshot } from './protocol'
import { createTakt, type Takt } from './takt'

/** How often the status bar item is refreshed while no panel asks for the fleet. */
const BACKGROUND_MS = 15_000
/** How long a read may take before the status bar item stops showing the last counts. */
const SLOW_MS = 3_000
/** Orca refuses longer status bar texts. */
const MAX_TOOLTIP = 256

const PROBLEM_TEXT: Record<Problem['kind'], string> = {
  missing: 'Takt not found',
  unreachable: 'Takt unreachable',
  timeout: 'Takt not answering',
  'too-large': 'Takt unreadable',
  invalid: 'Takt unreadable',
  failed: 'Takt error',
  worker: 'Takt error'
}

type StatusItem = { text: string; tone: 'neutral' | 'warning'; tooltip: string }

/** Never old counts: with a problem, the item names the problem instead. */
function statusItem({ data, problem }: Snapshot<Fleet>): StatusItem {
  if (problem || !data)
    return {
      text: PROBLEM_TEXT[problem?.kind ?? 'failed'],
      tone: 'warning',
      tooltip: problem?.message ? `Takt: ${problem.message}` : 'Open the Takt panel for details'
    }
  return {
    text: `${data.totals.running} running · ${data.totals.queued} queued`,
    tone: 'neutral',
    tooltip: data.summary ? `Takt: ${data.summary}` : 'Takt'
  }
}

let stop: (() => Promise<void>) | undefined

export function start(
  orca: OrcaWorkerApi,
  takt: Takt = createTakt(),
  open: () => Promise<void> = openPanel,
  { backgroundMs = BACKGROUND_MS, slowMs = SLOW_MS } = {}
): void {
  let shown = ''
  let lastError = ''
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function show(item: StatusItem): Promise<void> {
    const next = JSON.stringify(item)
    if (next === shown)
      return
    shown = next
    try {
      const tooltip = item.tooltip.slice(0, MAX_TOOLTIP)
      await orca.host.call('statusBar.update', { id: 'fleet', ...item, tooltip })
      lastError = ''
    } catch (error) {
      // The next reading tries again.
      shown = ''
      const message = errorMessage(error)
      if (message !== lastError)
        orca.log(`Could not update the status bar: ${message}`)
      lastError = message
    }
  }

  const notifier = createNotifier(orca, {
    readFleet: () => void refreshFleet(),
    readAccounts: () => void refreshAccounts()
  })

  async function refreshFleet(options?: { fresh: boolean }): Promise<Snapshot<Fleet>> {
    const slow = setTimeout(() => {
      if (!stopped)
        void show({ text: 'Waiting for Takt', tone: 'neutral', tooltip: 'Takt is slow to answer' })
    }, slowMs)
    const snapshot = await takt.fleet(options).finally(() => clearTimeout(slow))
    if (!stopped) {
      // Each reading postpones the background one, so an open panel replaces it.
      clearTimeout(timer)
      timer = setTimeout(() => void refreshFleet(), backgroundMs)
      void notifier.fleet(snapshot, takt.jobs())
      await show(statusItem(snapshot))
    }
    return snapshot
  }

  async function refreshAccounts(options?: { fresh: boolean }): Promise<Snapshot<Accounts>> {
    const snapshot = await takt.accounts(options)
    void notifier.accounts(snapshot)
    return snapshot
  }

  const actions = createActions({
    takt,
    readFleet: () => refreshFleet({ fresh: true }),
    readAccounts: () => refreshAccounts({ fresh: true })
  })

  orca.panels.handle('fleet', input => (input?.cached ? takt.fleet(input) : refreshFleet()))
  orca.panels.handle('accounts', input => (input?.cached ? takt.accounts(input) : refreshAccounts()))
  orca.panels.handle('log', input => takt.log(input?.id))
  orca.panels.handle('act', input => actions.start(input))
  orca.panels.handle('action', input => actions.state(input?.seen))
  orca.panels.handle('project', createProjectReader(orca))
  orca.commands.register('open', async () => {
    try {
      await open()
    } catch (error) {
      orca.log(`Could not open the panel: ${errorMessage(error)}`)
      throw error
    }
  })
  void refreshFleet()

  stop = async () => {
    stopped = true
    clearTimeout(timer)
    notifier.stop()
    await show({ text: 'Takt', tone: 'neutral', tooltip: 'Takt: not updating' })
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  start(orca)
}

export async function deactivate(): Promise<void> {
  await stop?.()
}
