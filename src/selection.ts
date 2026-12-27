import { win32 } from 'node:path'

// Send To appends the selection after the shortcut's arguments. Reject network
// paths, devices and switches, including in second-instance notifications.
export function explorerSelection(argv: string[]) {
  const start = argv.indexOf('--send-with-span')
  if (start < 1) return []
  const paths = argv.slice(start + 1)
  if (paths[0] === '--') paths.shift()
  return validatedPaths(paths)
}

export function forwardedSelection(data: unknown) {
  if (!data || typeof data !== 'object' || !('selection' in data)) return []
  return validatedPaths(data.selection)
}

function validatedPaths(paths: unknown): string[] {
  if (
    !Array.isArray(paths) ||
    paths.length > 256 ||
    paths.some(
      (path) =>
        typeof path !== 'string' ||
        !win32.isAbsolute(path) ||
        !/^[a-z]:[\\/]/i.test(path) ||
        /[:\x00-\x1f]/.test(path.slice(2)),
    )
  )
    return []
  return paths
}
