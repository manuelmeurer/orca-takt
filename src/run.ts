import { execFile, type ExecFileError } from 'node:child_process'

export type RunOptions = {
  /** Tried in order until one exists. */
  programs: readonly string[]
  timeoutMs: number
  maxBytes: number
}

export type RunResult = { error: ExecFileError | null; stdout: string; stderr: string }

function runOne(program: string, args: readonly string[], options: RunOptions): Promise<RunResult> {
  return new Promise(resolve => {
    execFile(
      program,
      args,
      {
        timeout: options.timeoutMs,
        maxBuffer: options.maxBytes,
        // A hung program may ignore SIGTERM.
        killSignal: 'SIGKILL',
        encoding: 'utf8'
      },
      (error, stdout, stderr) => resolve({ error, stdout, stderr })
    )
  })
}

/** Runs the first program that exists, without a shell. Null when none does. */
export async function run(args: readonly string[], options: RunOptions): Promise<RunResult | null> {
  for (const program of options.programs) {
    const result = await runOne(program, args, options)
    if (result.error?.code !== 'ENOENT')
      return result
  }
  return null
}
