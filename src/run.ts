import { execFile, spawn, type ExecFileError } from 'node:child_process'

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

/** Keeps the last bytes of a stream, in twice their memory however long it is. */
function createTail(maxBytes: number) {
  const kept = new Uint8Array(2 * maxBytes)
  let length = 0
  let total = 0
  return {
    add(chunk: Uint8Array): void {
      total += chunk.length
      const end = chunk.subarray(-maxBytes)
      if (length + end.length > kept.length) {
        kept.copyWithin(0, length - maxBytes, length)
        length = maxBytes
      }
      kept.set(end, length)
      length += end.length
    },
    read: () => ({ bytes: kept.subarray(Math.max(0, length - maxBytes), length), isCut: total > maxBytes })
  }
}

type TailResult = { error: ExecFileError | null; bytes: Uint8Array; isCut: boolean; stderr: string }

const MAX_STDERR = 4_096

/** execFile stops a program that prints more than `maxBytes`, and keeps the start. This reads on and keeps the end. */
function tailOne(program: string, args: readonly string[], { timeoutMs, maxBytes }: RunOptions): Promise<TailResult> {
  return new Promise(resolve => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const output = createTail(maxBytes)
    const errors = createTail(MAX_STDERR)
    const finish = (error: ExecFileError | null) => {
      clearTimeout(timer)
      resolve({ error, ...output.read(), stderr: new TextDecoder().decode(errors.read().bytes) })
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      // A program it started may still hold these open.
      child.stdout.destroy()
      child.stderr.destroy()
      finish(Object.assign(new Error('took too long'), { killed: true }))
    }, timeoutMs)
    child.on('error', finish)
    child.on('close', code =>
      finish(code === 0 ? null : Object.assign(new Error(`stopped with code ${code}`), { code }))
    )
    child.stdout.on('data', output.add)
    child.stderr.on('data', errors.add)
  })
}

type Runner<Result> = (program: string, args: readonly string[], options: RunOptions) => Promise<Result>

async function firstThatExists<Result extends { error: ExecFileError | null }>(
  runner: Runner<Result>,
  args: readonly string[],
  options: RunOptions
): Promise<Result | null> {
  for (const program of options.programs) {
    const result = await runner(program, args, options)
    if (result.error?.code !== 'ENOENT')
      return result
  }
  return null
}

/** Runs the first program that exists, without a shell. Null when none does. */
export function run(args: readonly string[], options: RunOptions): Promise<RunResult | null> {
  return firstThatExists(runOne, args, options)
}

/** Like `run`, for output of any length, of which it keeps the end. */
export function runTail(args: readonly string[], options: RunOptions): Promise<TailResult | null> {
  return firstThatExists(tailOne, args, options)
}
