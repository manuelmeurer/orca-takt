// Synthetic readings with everything that can be changed. Used by the tests.

export const host = {
  os: 'Linux',
  online: true,
  coordinator: false,
  paused: false,
  interactive: false,
  auto_sleep: false,
  keep_cores: 2,
  keep_mem: 4096,
  sleep_after: 600
}

export const job = (kind: 'job' | 'queue', id: string, title: string, machine?: string) => ({
  kind,
  id,
  title,
  machine,
  badge: kind === 'job' ? 'running' : 'queued',
  job: { project: 'engine', requested_by: 'Claude Code', cores: 1, memory: 1024 }
})

const machine = (title: string, extra: object = {}, badge = 'ready') => ({ kind: 'machine', title, badge, host: { ...host, ...extra } })

export const rows = [
  machine('base', { coordinator: true }),
  machine('busy'),
  machine('idle'),
  machine('dozing', { online: false, can_wake: true }, 'asleep'),
  job('job', 'test-1', 'Unit tests', 'busy'),
  job('queue', 'lint-2', 'Lint')
]

export const fleetJson = { admin: true, rows, log: rows.filter(({ kind }) => kind !== 'machine').map(row => ({ ...row, kind: 'recent' })) }

const account = (id: string, extra: object = {}) => ({
  title: 'Codex',
  subtitle: id,
  provider: 'codex',
  account: id,
  impact: 'New launches only.',
  meters: [{ name: 'Weekly', used: 5 }],
  ...extra
})

export const accountsJson = { rows: [account('work', { badge: 'Selected', auto: false }), account('home', { switch: true })] }
