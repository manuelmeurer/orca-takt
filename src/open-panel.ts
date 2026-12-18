import { run, type RunOptions } from './run'

const OPTIONS: RunOptions = {
  programs: ['/Applications/Orca.app/Contents/Resources/bin/orca', '/usr/local/bin/orca', 'orca'],
  timeoutMs: 10_000,
  maxBytes: 4 * 1024 * 1024
}

async function orcaCli(args: readonly string[]): Promise<string> {
  const result = await run(args, OPTIONS)
  if (!result)
    throw new Error('the orca command was not found')
  if (result.error)
    throw new Error((result.stderr.trim() || result.error.message).slice(0, 300))
  return result.stdout
}

/** The key of this plugin, whose publisher depends on where it was installed from. */
export function findPluginKey(listJson: string): string | null {
  const answer = JSON.parse(listJson) as {
    result?: { plugins?: { pluginKey?: string; status?: string }[] }
  }
  // The copy this worker belongs to is running; a disabled or pending one can't be opened.
  const plugin = answer.result?.plugins?.find(
    ({ pluginKey, status }) => pluginKey?.endsWith('.takt-sidebar') && status === 'running'
  )
  return plugin?.pluginKey ?? null
}

/** The host API has no method that shows a panel, so this asks Orca's CLI. */
export async function openPanel(): Promise<void> {
  const key = findPluginKey(await orcaCli(['plugin', 'list', '--json']))
  if (!key)
    throw new Error('Orca does not list this plugin as running')
  await orcaCli(['plugin', 'open', key])
}
