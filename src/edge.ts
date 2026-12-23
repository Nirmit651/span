import { screen, BrowserWindow } from 'electron'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { mac, panel } from './media.ts'
import { command, unit, type Point, type Rect, type Action } from './input.ts'
import type { Link } from './link.ts'

import { entry, opposite, edge, type Side } from './input.ts'
export class Control {
  link: Link
  helper = spawn(join(__dirname, mac ? 'input' : 'input.exe'))
  available = false
  side: Side = 'right'
  display = screen.getPrimaryDisplay().id
  allow = false
  shareDrag = false
  receiving = false
  remote?: Rect
  portal?: BrowserWindow
  pos = { x: 0, y: 0 }
  cooldown = 0
  crossing = 0
  drag?: { id: number; x: number; y: number; moved: boolean }
  warn = (s: string) => {}
  offer = (id: number) => {}
  fileClipboard = (paths: string[]) => {}
  changed = () => {}
  busy = () => false
  viewing = () => false
  constructor(link: Link) {
    this.link = link
    this.helper.stdin.on('error', () => this.fail())
    this.helper.on('error', () => this.fail())
    this.helper.on('exit', () => this.fail())
    createInterface({ input: this.helper.stdout }).on('line', (line) => {
      if (line === 'copied')
        this.warn('Files copied. Paste before clearing the transfer or disconnecting.')
      if (line === 'copyfailed')
        this.warn('Clipboard unavailable. Try dragging the files out instead.')
      if (line.split(' ', 1)[0] === 'files')
        this.fileClipboard(
          line
            .split(' ')
            .slice(1)
            .map((p) => Buffer.from(p, 'hex').toString()),
        )
      if (line === 'available') {
        this.available = true
        this.changed()
      }
      if (line === 'permission') {
        this.available = false
        this.changed()
      }
      if (line === 'resizefailed')
        this.warn(
          'Resize unavailable. Focus the original and check that it is resizable and not maximized.',
        )
      if (line === 'blocked') {
        if (this.receiving) this.release()
        this.warn('Input blocked. Bring the original window forward and check Accessibility.')
      }
      if (line.startsWith('probe ')) this.detect(line.split(' ').slice(1).map(Number))
    })
    setInterval(() => {
      if (
        !this.link.online ||
        this.portal ||
        this.receiving ||
        (this.busy() && !this.viewing()) ||
        Date.now() < this.cooldown ||
        (!this.allow && !this.shareDrag)
      )
        return
      if (this.shareDrag) this.write('probe')
      else this.cross(screen.getCursorScreenPoint())
    }, 35)
  }
  fail() {
    this.available = false
    this.allow = this.shareDrag = false
    this.release()
    this.warn('Input helper stopped. Restart Span to restore control.')
  }
  get bounds() {
    return (
      screen.getAllDisplays().find((d) => d.id === this.display) ?? screen.getPrimaryDisplay()
    ).bounds
  }
  write(s: string) {
    if (!this.helper.stdin.writable) return
    if (this.helper.stdin.writableLength > 65536) {
      this.helper.stdin.end('reset\n')
      this.fail()
      return
    }
    this.helper.stdin.write(s + '\n')
  }
  target(id: number) {
    const b = this.bounds
    const r = mac ? b : screen.dipToScreenRect(null, b)
    this.write(['target', id, r.x, r.y, r.width, r.height].join(' '))
  }
  input(a: Action) {
    const cmd = command(a, !!this.link.peer?.mac, mac)
    if (cmd) this.write(cmd)
  }
  warp(p: Point) {
    const pt = mac ? p : screen.dipToScreenPoint(p)
    this.write('warp ' + Math.round(pt.x) + ' ' + Math.round(pt.y))
  }
  detect([x, y, down, id, wx, wy]: number[]) {
    if (
      !this.link.online ||
      !this.shareDrag ||
      this.portal ||
      this.receiving ||
      (this.busy() && !this.viewing())
    )
      return
    const p = mac ? { x, y } : screen.screenToDipPoint({ x, y })
    if (!down) {
      this.drag = undefined
      this.cross(p)
      return
    }
    this.crossing = 0
    if (!id) return
    if (!this.drag) {
      this.drag = { id, x: wx, y: wy, moved: false }
      return
    }
    if (id === this.drag.id && Math.hypot(wx - this.drag.x, wy - this.drag.y) > 24)
      this.drag.moved = true
    if (this.drag.moved && this.drag.id === id && edge(p, this.bounds, this.side)) {
      this.cooldown = Date.now() + 2500
      this.drag = undefined
      this.offer(id)
    }
  }
  cross(p: Point) {
    const b = this.bounds
    if (this.busy() || !this.allow || !this.remote || !edge(p, b, this.side)) {
      this.crossing = 0
      return
    }
    if (++this.crossing < 4) return
    this.crossing = 0
    const t =
      this.side === 'left' || this.side === 'right' ? (p.y - b.y) / b.height : (p.x - b.x) / b.width
    this.pos = entry(opposite[this.side], t)
    const w = (this.portal = panel('portal', {
      width: 480,
      height: 340,
      x: Math.round(b.x + b.width / 2 - 240),
      y: Math.round(b.y + b.height / 2 - 170),
      frame: false,
      alwaysOnTop: true,
      show: false,
      resizable: false,
    }))
    w.once('ready-to-show', () => {
      if (this.portal !== w) return
      w.show()
      w.focus()
      this.warp(this.center())
      this.link.send('enter', this.pos)
    })
    w.on('blur', () => this.release())
    w.on('closed', () => {
      if (this.portal === w) this.release()
    })
    w.webContents.on('render-process-gone', () => this.release())
    this.changed()
  }
  center() {
    const b = this.portal!.getContentBounds()
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }
  }
  forward(a: Action) {
    if (!this.portal || !this.remote) return
    if (a.type === 'reset') return this.release()
    if (a.type === 'move') {
      const c = this.center(),
        p = screen.getCursorScreenPoint()
      const dx = p.x - c.x,
        dy = p.y - c.y
      if (!dx && !dy) return
      this.warp(c)
      const x = this.pos.x + dx / this.remote.width,
        y = this.pos.y + dy / this.remote.height
      if (
        (this.side === 'right' && x < 0) ||
        (this.side === 'left' && x > 1) ||
        (this.side === 'top' && y > 1) ||
        (this.side === 'bottom' && y < 0)
      )
        return this.release()
      this.pos = { x: unit(x), y: unit(y) }
    }
    this.link.send('desktop', a.type === 'key' ? a : { ...a, ...this.pos })
  }
  advertise() {
    const { width, height } = this.bounds
    this.link.send('display', this.allow ? { width, height } : null)
  }
  receive(op: string, data: any) {
    if (op === 'display') {
      this.remote =
        data && [data.width, data.height].every((n) => Number.isInteger(n) && n > 0 && n <= 32768)
          ? { ...data, x: 0, y: 0 }
          : undefined
      if (!this.remote) this.release()
      this.changed()
    }
    if (op === 'leave') this.release(false)
    if (op === 'enter') {
      if (
        !this.allow ||
        this.busy() ||
        this.portal ||
        !data ||
        !command({ type: 'move', button: 0, x: data.x, y: data.y }, false, mac)
      )
        return this.link.send('leave')
      this.receiving = true
      this.target(0)
      this.input({ type: 'move', button: 0, x: data.x, y: data.y })
      this.changed()
    }
    if (op === 'desktop' && this.allow && this.receiving) this.input(data)
  }
  release(notify = true) {
    const w = this.portal
    this.portal = undefined
    if (w || this.receiving) {
      if (notify) this.link.send('leave')
      this.write('reset')
      this.receiving = false
      if (w && !w.isDestroyed()) {
        w.destroy()
        const b = this.bounds
        const p = entry(this.side, ['left', 'right'].includes(this.side) ? this.pos.y : this.pos.x)
        this.warp({ x: b.x + 8 + p.x * (b.width - 16), y: b.y + 8 + p.y * (b.height - 16) })
      }
      this.changed()
    }
    this.drag = undefined
    this.cooldown = Date.now() + 1000
  }
}
