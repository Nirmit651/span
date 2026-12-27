import { app, shell } from 'electron'
import { existsSync, lstatSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import { explorerSelection } from './selection.ts'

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
    return win32.normalize(link.target).toLowerCase() === win32.normalize(target).toLowerCase()
      ? 'current'
      : 'old'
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
          }) ||
          inspect() !== 'current'
        )
          throw Error('write')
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

export function watchSelection(receive: (paths: string[]) => void) {
  if (!app.isPackaged) return
  if (process.platform === 'darwin') {
    const take = require('./service.node') as () => string[]
    setInterval(() => {
      const paths = take()
      if (paths.length) receive(paths)
    }, 100).unref()
    return () => {
      take()
    }
  } else if (process.platform === 'win32') {
    const collect = (argv: string[]) => {
      const paths = explorerSelection(argv)
      if (paths.length) receive(paths)
    }
    app.on('second-instance', (_, argv) => collect(argv))
    collect(process.argv)
  }
}
