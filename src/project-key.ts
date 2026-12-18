import { MAX_LABEL } from './protocol'

/** Projects are the same if their keys are. Cut like Takt's names; macOS may spell accents apart. */
export function projectKey(name: string): string {
  return name.normalize().trim().slice(0, MAX_LABEL).trim().toLowerCase()
}
