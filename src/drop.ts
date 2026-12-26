import type { WebContents } from 'electron'
import type { Rect } from './input.ts'
import { panel } from './media.ts'

// Created only on explicit opt-in. Never focus this window during a native drag.
export function fileTarget(macPeer: boolean, windowHint = false) {
  const w = panel('drop', {
    width: 168,
    height: 84,
    frame: false,
    show: false,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
  })
  if (windowHint) w.setIgnoreMouseEvents(true)
  let timer: NodeJS.Timeout | undefined
  let current: Rect | undefined
  function clear() {
    clearTimeout(timer)
    timer = undefined
  }
  w.once('closed', clear)
  w.webContents.on('render-process-gone', () => w.destroy())
  function update(zone?: Rect, released = false) {
    if (w.isDestroyed()) return
    if (!zone && released && current) {
      // Native drop delivery may follow the helper's mouse-up sample.
      timer ??= setTimeout(() => update(), 250)
      return
    }
    clear()
    if (!zone) {
      if (current) w.hide()
      current = undefined
      return
    }
    if (current === zone || w.webContents.isLoading()) return
    current = zone
    w.setBounds(zone)
    w.webContents.send('update', windowHint ? 'windowHint' : 'peer', macPeer)
    w.showInactive()
  }
  function accepts(sender: WebContents) {
    return !windowHint && !!current && !w.isDestroyed() && sender === w.webContents && w.isVisible()
  }
  return { w, update, accepts }
}
