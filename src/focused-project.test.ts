import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createProjectReader, projectNames } from './focused-project'
import { projectKey } from './project-key'

const listed = [
  { id: 'shop', name: 'Web Shop', path: '/code/web-shop' },
  { id: 'kit', name: 'kit', path: '/code/kit.git' },
  { id: 'docs', name: 'docs', path: 'C:\\code\\Docs' },
  { id: 'renamed', name: 'docs', path: '/code/manual' }
]

test("knows a project by its repository's folder, and by Orca's name only without one", () => {
  const cases = [
    [{ kind: 'worktree', path: '/workspaces/web-shop/new-cart', project: 'Web Shop', projectId: 'shop' }, ['web-shop']],
    // Another project's folder may be named so.
    [{ kind: 'worktree', path: '/workspaces/docs/typo', project: 'docs', projectId: 'renamed' }, ['manual']],
    [{ kind: 'worktree', path: '/workspaces/kit/engine', project: 'kit', projectId: 'kit' }, ['kit']],
    [{ kind: 'worktree', path: 'C:\\workspaces\\Docs\\typo', project: 'docs', projectId: 'docs' }, ['docs']],
    // Orca lists at most 500 projects.
    [{ kind: 'worktree', path: '/workspaces/engine/fix', project: 'My engine', projectId: 'cut' }, ['my engine', 'engine']],
    [{ kind: 'folder', path: '/code/notes/', project: null, projectId: null }, ['notes']],
    [{ kind: 'folder', path: '/', project: null, projectId: null }, []]
  ] as const
  for (const [workspace, expected] of cases)
    assert.deepEqual(projectNames(workspace, listed), expected, workspace.path)
})

test("compares names as cut by the parser, in any case and either spelling of accents", () => {
  assert.equal(projectKey('Café'), projectKey('cafe\u0301'))
  assert.equal(projectKey('x'.repeat(60)), projectKey('X'.repeat(40)))
})

async function mount(options: { capabilities?: string[]; context?: () => unknown } = {}) {
  const worktree = { kind: 'worktree', branch: 'main', hostId: 'local' }
  const host = mockHost({
    capabilities: options.capabilities ?? ['workspace:read'],
    results: {
      'workspace.readContext':
        options.context ?? (() => ({ workspaceId: 'w1', branch: 'main', displayName: 'main', terminals: [] })),
      'workspace.list': {
        workspaces: [
          { ...worktree, id: 'w1', name: 'new-cart', project: 'Web Shop', projectId: 'shop', path: '/workspaces/web-shop/new-cart' },
          { ...worktree, id: 'w2', name: 'main', project: 'kit', projectId: 'kit', path: '/code/kit' }
        ],
        truncated: false
      },
      'project.list': {
        projects: listed.map(project => ({ ...project, kind: 'git', hostId: 'local' })),
        truncated: false
      }
    }
  })
  const worker = await mountWorker(
    { default: orca => void orca.panels.handle('project', createProjectReader(orca)) },
    { host }
  )
  return { host, read: () => worker.request('project') }
}

test('reads the focused project, and lists the workspaces again only after the focus moved', async () => {
  let workspaceId = 'w1'
  const { host, read } = await mount({
    context: () => ({ workspaceId, branch: 'main', displayName: 'main', terminals: [] })
  })
  assert.deepEqual(await read(), { names: ['web-shop'] })
  await read()
  assert.equal(host.callsOf('workspace.list').length, 1)
  workspaceId = 'w2'
  assert.deepEqual(await read(), { names: ['kit'] })
  workspaceId = 'unlisted'
  assert.equal(await read(), null)
  assert.deepEqual(host.refusals, [])
})

test('knows no project without a focused workspace, and asks for nothing without the capability', async () => {
  const unfocused = await mount({ context: () => null })
  assert.equal(await unfocused.read(), null)
  const refused = await mount({ capabilities: [] })
  assert.equal(await refused.read(), null)
  assert.deepEqual(refused.host.calls, [])
})
