import { app, shell } from 'electron'
import { existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import { nativePath } from './native-path.ts'
import { explorerSelection, forwardedSelection } from './selection.ts'

const args = '--send-with-span --'
const description = 'Offer selected files to the paired computer'

// Keep the preference independent of the peer profile and ephemeral pairing.
export function explorerShortcut(path: string, target: string, disabled: string) {
  function inspect() {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return 'missing'
    if (!stat.isFile() || stat.isSymbolicLink()) return 'conflict'
    const link = shell.readShortcutLink(path)
    if (
      link.args !== args ||
      link.description !== description ||
      win32.basename(link.target).toLowerCase() !== 'span.exe' ||
      !/^[a-z]:[\\/]/i.test(link.target)
    )
      return 'conflict'
    // Windows may expand an 8.3 temp directory name when reading a link.
    if (win32.normalize(link.target).toLowerCase() === win32.normalize(target).toLowerCase())
      return 'current'
    if (
      existsSync(link.target) &&
      realpathSync.native(link.target).toLowerCase() === realpathSync.native(target).toLowerCase()
    )
      return 'current'
    return 'old'
  }
  return (requested?: boolean) => {
    const on = requested ?? !existsSync(disabled)
    const state = inspect()
    if (state === 'conflict') throw Error('conflict')
    if (on) {
      if (state !== 'current') {
        mkdirSync(dirname(path), { recursive: true })
        if (
          !shell.writeShortcutLink(path, state === 'old' ? 'replace' : 'create', {
            target,
            args,
            description,
          })
        )
          throw Error('shortcut ' + state + ' write failed')
        const result = inspect()
        if (result !== 'current') throw Error('shortcut read-back: ' + result)
      }
      if (existsSync(disabled)) unlinkSync(disabled)
    } else {
      if (requested === false) writeFileSync(disabled, 'off')
      if (state === 'current' || state === 'old') unlinkSync(path)
    }
    return on
  }
}

export function setShortcut(on?: boolean) {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  return explorerShortcut(
    join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo', 'Send with Span.lnk'),
    process.execPath,
    join(app.getPath('userData'), 'explorer-disabled'),
  )(on)
}

// Chromium can reorder or append switches to second-instance argv. Send
// just the parsed file list, then validate it again in the receiving app.
export function claimInstance() {
  return app.requestSingleInstanceLock(
    process.platform === 'win32' ? { selection: explorerSelection(process.argv) } : undefined,
  )
}
export function watchExplorer(receive: (paths: string[]) => void) {
  app.on('second-instance', (_, _argv, _cwd, data) => {
    const paths = forwardedSelection(data)
    if (paths.length) receive(paths)
  })
  const initial = explorerSelection(process.argv)
  if (initial.length) receive(initial)
}

export function watchSelection(receive: (paths: string[]) => void) {
  if (!app.isPackaged) return
  if (process.platform === 'darwin') {
    const take = require(nativePath('service.node')) as () => string[]
    setInterval(() => {
      const paths = take()
      if (paths.length) receive(paths)
    }, 100).unref()
    return () => {
      take()
    }
  } else if (process.platform === 'win32') {
    watchExplorer(receive)
  }
}
