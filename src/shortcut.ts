import { app, shell } from 'electron'
import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { explorerSelection } from './selection.ts'

const args = '--send-with-span --'
const shortcut = () =>
  join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo', 'Send with Span.lnk')
export function shortcutEnabled() {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  try {
    const link = shell.readShortcutLink(shortcut())
    return link.target === process.execPath && link.args === args
  } catch {
    return false
  }
}
export function setShortcut(on: boolean) {
  if (process.platform !== 'win32' || !app.isPackaged) return
  const path = shortcut()
  if (on) {
    if (existsSync(path) && !shortcutEnabled()) throw Error()
    if (
      !shell.writeShortcutLink(path, {
        target: process.execPath,
        args,
        description: 'Offer selected files to the paired computer',
      })
    )
      throw Error()
  } else if (shortcutEnabled()) unlinkSync(path)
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
