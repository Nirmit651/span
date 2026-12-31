import { basename, dirname, join } from 'node:path'

// Installers keep signed helpers on disk so spawning one never extracts a
// temporary executable. Development builds keep them next to main.cjs.
export function nativePath(name: string, dist = __dirname) {
  return basename(dirname(dist)) === 'app.asar'
    ? join(dist, '..', '..', 'native', name)
    : join(dist, name)
}
