// The few Node APIs the worker uses, so type-checking needs no @types/node.
declare module 'node:child_process' {
  export type ExecFileError = Error & { code?: string | number | null; killed?: boolean }
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout: number; maxBuffer: number; killSignal: string; encoding: 'utf8' },
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown

  type Stream = { on(event: 'data', listener: (chunk: Uint8Array) => void): void; destroy(): void }
  export function spawn(
    file: string,
    args: readonly string[],
    options: { stdio: ['ignore', 'pipe', 'pipe'] }
  ): {
    stdout: Stream
    stderr: Stream
    kill(signal: string): void
    on(event: 'error', listener: (error: ExecFileError) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
  }
}

// Used by the tests.
declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function rmSync(path: string, options: { recursive: boolean }): void
  export function writeFileSync(path: string, data: string, options?: { mode: number }): void
}
declare module 'node:os' {
  export function tmpdir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
}
