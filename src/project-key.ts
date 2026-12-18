/** Projects are the same if their keys are. Cut as src/parse.ts cuts Takt's names; macOS may spell accents apart. */
export function projectKey(name: string): string {
  return name.normalize().trim().slice(0, 40).trim().toLowerCase()
}
