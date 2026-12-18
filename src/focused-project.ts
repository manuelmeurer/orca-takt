import type { OrcaWorkerApi } from 'orca/worker'
import { projectKey } from './project-key'
import type { FocusedProject } from './protocol'

type Workspace = { kind: 'worktree' | 'folder'; path: string; project?: string | null; projectId?: string | null }
type Project = { id: string; name: string; path: string }

/** Of a path on any host, so also one with backslashes. */
function folders(path: string): string[] {
  return path.split(/[\\/]/).filter(Boolean)
}

/** Takt names a job's project after the main checkout's folder, also in a worktree, or after a bare repository. */
export function projectNames({ kind, path, project, projectId }: Workspace, projects: Project[]): string[] {
  const known = projects.find(({ id }) => id === projectId)
  const repository = known && folders(known.path).at(-1)?.replace(/\.git$/, '')
  // Orca puts a worktree in a folder named after its repository.
  const unlisted = kind === 'folder' ? folders(path).at(-1) : folders(path).at(-2)
  // A display name may be that of another project's folder, so it is only a guess.
  const names = repository ? [repository] : [project, unlisted]
  return [...new Set(names.flatMap(name => (name ? projectKey(name) : [])))]
}

/** Reads the project of the workspace that is focused in Orca. */
export function createProjectReader({ host, grantedCapabilities }: OrcaWorkerApi): () => Promise<FocusedProject | null> {
  // The panel asks whenever a terminal is renamed, which agents do all the time.
  let last: { workspaceId: string; project: FocusedProject } | undefined

  return async () => {
    if (!grantedCapabilities.includes('workspace:read'))
      return null
    const workspaceId = (await host.call('workspace.readContext'))?.workspaceId
    if (!workspaceId)
      return null
    if (last?.workspaceId === workspaceId)
      return last.project
    const [{ workspaces }, { projects }] = await Promise.all([host.call('workspace.list'), host.call('project.list')])
    const workspace = workspaces.find(({ id }) => id === workspaceId)
    if (!workspace)
      return null
    last = { workspaceId, project: { names: projectNames(workspace, projects) } }
    return last.project
  }
}
