import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { describeBuild, recordBuild } from './build-record.mjs'

// Refresh only a known development copy. Never patch an installer or replace
// executables, even when a different native build is available.
export async function refreshWindows(bundle, files, info, root = '.') {
  const records = resolve(root, 'out/build-records')
  const source = resolve(root, 'dist')
  const target = join(bundle, 'resources/app/dist')
  if (basename(bundle) !== 'Span' || existsSync(join(bundle, 'AppxManifest.xml')))
    throw Error('Expected an unpackaged Span development folder')
  for (const dir of [bundle, join(bundle, 'resources'), dirname(target), target])
    if (!lstatSync(dir).isDirectory()) throw Error('Expected a directory: ' + dir)
  const { id, record } = await describeBuild(bundle, ...info)
  const previous = join(records, id + '.json')
  if (!existsSync(previous) || readFileSync(previous, 'utf8') !== record)
    throw Error('No matching build record for this app and Electron version. Make a full package.')
  const changed = files.filter((file) => {
    const dest = join(target, file)
    if (!lstatSync(dest).isFile()) throw Error('Unexpected file type: ' + dest)
    return !readFileSync(join(source, file)).equals(readFileSync(dest))
  })
  if (changed.includes('input.exe')) throw Error('Windows helper changed. Make a full package.')
  if (!changed.length) return console.log('Span is already up to date')
  if (process.platform === 'win32')
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'if (Get-Process -Name Span -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:SPAN_REFRESH_EXE }) { throw "Quit Span before refreshing this copy" }',
      ],
      { env: { ...process.env, SPAN_REFRESH_EXE: join(bundle, 'Span.exe') }, stdio: 'inherit' },
    )
  const backup = mkdtempSync(join(dirname(bundle), 'Span-assets-'))
  const saved = []
  try {
    for (const file of changed) {
      const dest = join(target, file)
      renameSync(dest, join(backup, file))
      saved.push(file)
      copyFileSync(join(source, file), dest)
    }
    const path = await recordBuild(bundle, records, ...info)
    console.log(
      'Refreshed',
      changed.length,
      'app files, kept both executables in place. Record',
      path,
    )
  } catch (err) {
    for (const file of saved.reverse()) renameSync(join(backup, file), join(target, file))
    throw err
  }
  rmSync(backup, { recursive: true })
}
