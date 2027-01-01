import { screen, BrowserWindow } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { nativePath } from './native-path.ts'
import { createInterface } from 'node:readline'
import { mac, panel } from './media.ts'
import {
  command,
  entry,
  opposite,
  edge,
  type Side,
  type Point,
  type Rect,
  type Action,
} from './input.ts'
import { FileEdge, WindowDrag, fillsWorkArea, type Drop } from './drag.ts'
import { DesktopPointer, everyTick } from './pointer.ts'
import { Playback } from './playback.ts'
import type { Link } from './link.ts'
import {
  desktopStep,
  EdgeDwell,
  across,
  onSeam,
  validLayout,
  peerArrangement,
  vertical,
  type Layout,
  type Alignment,
} from './layout.ts'

export class Control {
  link: Link
  private helper?: ChildProcessWithoutNullStreams
  private idle = false
  private secondary: boolean
  private polling?: ReturnType<typeof setInterval>
  private probeSince?: number
  available = false
  failed = false
  side: Side = mac ? 'right' : 'left'
  alignment: Alignment = 'full'
  revision = 0
  layoutChanged = () => {}
  displayStatus = (_status: string) => {}
  peerDisplay?: Layout
  display = screen.getPrimaryDisplay().id
  allow = false
  shareDrag = false
  receiving = false
  private pointer?: DesktopPointer
  pointerTiming?: DesktopPointer['timing']
  recenterTiming?: { samples: number; pauses: number; peak: number }
  private tick?: () => void
  private pulseSince = 0
  private nativeTimer = !mac
  remote?: Rect
  portal?: BrowserWindow
  pos = { x: 0, y: 0 }
  private tracking?: {
    id: number
    source: Rect
    lastMove?: number
    afterRecenter?: boolean
    stop: () => void
    pendingSince: number
    actions: Action[]
  }
  cooldown = 0
  crossing = new EdgeDwell()
  drag = new WindowDrag()
  private fileEdge = new FileEdge()
  private filesEnabled = false
  get fileDrag() {
    return this.filesEnabled
  }
  set fileDrag(value: boolean) {
    this.fileEdge.reset()
    this.filesEnabled = value
  }
  dropZone = (_zone?: Rect, _released?: boolean) => {}
  directDrag = false
  warn = (s: string) => {}
  offer = (_drop: Drop) => {}
  private clipRequest = 0
  private versionReply?: (version?: number) => void
  clipboardVersion() {
    // A retired session must never consume the next session's first sample.
    this.versionReply?.()
    const request = ++this.clipRequest
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => this.versionReply?.(), 2000)
      this.versionReply = (version) => {
        clearTimeout(timer)
        this.versionReply = undefined
        if (version !== undefined && Number.isSafeInteger(version) && version >= 0) resolve(version)
        else reject(Error('Clipboard counter unavailable'))
      }
      this.write('clipversion ' + request)
    })
  }
  fileClipboard = (paths?: string[]) => {}
  changed = () => {}
  keyboardBlocked = (_blocked: boolean) => {}
  sourceStatus = (_generation: number, _state: string) => {}
  browserOwner = (_id: number, _name: string) => {}
  private chooser?: { command: string; active: () => boolean; attempts: number }
  chooserResult = (visible: boolean) => {
    if (!visible) this.warn('Look for the Tab sound panel in your browser’s windows.')
  }
  showChooser(window: number, tag: string, active: () => boolean) {
    const command = 'chooser ' + window + ' ' + tag
    this.chooser = { command, active, attempts: 0 }
    this.write(command)
  }
  private chooserReply(visible: boolean) {
    const request = this.chooser
    // Chrome may still be opening or restoring the panel. Keep the native
    // input helper responsive while Windows processes the move.
    if (!mac && !visible && request && request.attempts < 6) {
      setTimeout(() => {
        if (this.chooser === request && request.active()) this.write(request.command)
      }, 50 * ++request.attempts)
      return
    }
    this.chooser = undefined
    if (!request || request.active()) this.chooserResult(visible)
  }
  parked = false
  onDisplay = false
  playback: Playback
  returnPending = false
  private clickError = ''
  busy = () => false
  viewerId = (_id?: number) => 0
  canOfferWindow = () => this.shareDrag && !this.busy()
  dragHint = (_ready: boolean, _id?: number) => {}
  constructor(link: Link, first?: Control, slot = first ? 1 : 0) {
    this.link = link
    this.secondary = !!first
    this.playback = new Playback(
      (line) => this.write(line),
      (message) => this.warn(message),
      () => this.changed(),
      first?.playback,
      slot,
    )
  }
  start() {
    this.idle = false
    if (this.failed || this.helper) return
    const helper = (this.helper = spawn(nativePath(mac ? 'input' : 'input.exe')))
    const lost = () => {
      if (this.helper === helper) this.fail()
    }
    helper.stdin.on('error', lost)
    helper.on('error', lost)
    helper.on('exit', lost)
    const messages = createInterface({ input: helper.stdout })
    messages.on('error', lost)
    messages.on('line', (line) => {
      if (this.helper !== helper || this.failed) return
      if (line === 'playing' || line === 'playbackfailed' || line === 'playbackend') {
        if (line === 'playing') {
          this.parked = true
          this.onDisplay = !mac
        }
        this.playback.reply(line)
        return
      }
      if (line === 'idle' && this.idle) return this.stop()
      if (line.startsWith('displaystatus ')) return this.displayStatus(line.slice(14))
      if (line === 'releasefailed') {
        this.fail()
        this.warn('The system could not release all input. Check held keys and buttons locally.')
        return
      }
      if (line.startsWith('clipversion ')) {
        const [, request, value] = line.split(' ')
        if (Number(request) === this.clipRequest) this.versionReply?.(Number(value))
        return
      }
      if (line === 'copied')
        this.warn('Files copied. Paste before clearing the transfer or disconnecting.')
      if (line === 'copyfailed')
        this.warn('Clipboard unavailable. Try dragging the files out instead.')
      if (line === 'copyskipped')
        this.warn(
          'Clipboard changed or unavailable. Your files are ready. Choose Copy files to retry.',
        )
      if (line === 'filesfailed') this.fileClipboard()
      if (line === 'files' || line.startsWith('files '))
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
      if (line === 'returnpending') {
        if (!this.returnPending) {
          this.returnPending = true
          this.parked = false
          this.changed()
        }
        setTimeout(() => {
          if (this.returnPending) this.write('retryreturn')
        }, 1500).unref()
      }
      if (['parked', 'displayparked', 'unparked', 'parkfailed', 'restorefailed'].includes(line)) {
        if (this.returnPending && this.idle) this.write('idle')
        this.returnPending = false
        this.onDisplay = line === 'displayparked'
        this.parked = line === 'parked' || this.onDisplay
        this.changed()
      }
      if (line === 'parkfailed')
        this.warn('This window could not move aside. Keep it open while sharing.')
      if (line === 'restorefailed') {
        if (this.playback.phase) this.playback.releaseStandby()
        this.warn('Could not move the original back. Reposition it on this computer.')
      }
      if (line === 'resizefailed')
        this.warn(
          'Resize unavailable. Focus the original and check that it is resizable and not maximized.',
        )
      if (line === 'nocontrol')
        this.clickError = 'Try a plain click or turn off Move the original aside in Settings.'
      if (line === 'unconfirmed')
        this.clickError = 'macOS did not confirm the click. Check the result before clicking again.'
      if (line === 'blocked' || line === 'blocked key' || line === 'blocked click') {
        const desktop = !!(this.receiving || this.portal)
        if (desktop) this.release()
        else if (line !== 'blocked') this.keyboardBlocked(true)
        if (desktop) this.warn('Desktop control stopped. Check input permissions and cross again.')
        else if (line !== 'blocked' || this.clickError) this.warn(this.clickError || inputWarning)
        this.clickError = ''
      }
      if (line === 'keyboard ready') this.keyboardBlocked(false)
      if (line === 'chooserready' || line === 'chooserfailed')
        this.chooserReply(line === 'chooserready')
      if (line.startsWith('browser ')) {
        const [, id, name] = line.split(' ')
        this.browserOwner(Number(id), name)
      }
      if (line.startsWith('source ')) {
        const [, generation, state] = line.split(' ')
        this.sourceStatus(Number(generation), state)
      }
      if (line === 'pulse' || line === 'pulsefailed') {
        this.pulseSince = 0
        if (line === 'pulsefailed') {
          this.nativeTimer = false
          this.release()
          this.warn('Fast pointer timing unavailable. Cross again to use standard timing.')
          return
        }
        this.tick?.()
        this.requestPulse()
      }
      if (line.startsWith('motion ')) this.motion(line.split(' ').slice(1).map(Number))
      if (line.startsWith('probe ')) {
        const sent = this.probeSince
        this.probeSince = undefined
        if (sent === undefined || this.portal || this.receiving) return
        if (line === 'probe failed' || performance.now() - sent > 48) {
          this.crossing.reset(true)
          if (this.drag.ready) this.dragHint(false)
          this.drag.cancel()
          this.fileEdge.reset()
          this.dropZone()
          return
        }
        this.detect(line.split(' ').slice(1).map(Number))
      }
    })
    if (this.secondary) return
    this.polling = setInterval(() => {
      if (this.pulseSince && performance.now() - this.pulseSince > 500) {
        this.pulseSince = 0
        this.nativeTimer = false
        this.release()
        this.warn('Pointer timing stalled. Control returned to this computer.')
      }
      if (
        !this.link.online ||
        this.portal ||
        this.receiving ||
        (this.busy() && !this.fileDrag && !this.viewerId() && !this.canOfferWindow()) ||
        (Date.now() < this.cooldown && !this.shareDrag && !this.fileDrag && !this.viewerId()) ||
        (!this.allow && !this.shareDrag && !this.fileDrag && !this.viewerId())
      )
        return
      if (
        this.probeSince === undefined &&
        (this.shareDrag || this.fileDrag || this.viewerId() || this.remote)
      ) {
        this.probeSince = performance.now()
        this.write('probe')
      }
    }, 16)
  }
  disconnect() {
    this.idle = true
    // The Mac helper may still owe a hidden window its original position.
    this.write('idle')
  }
  stop() {
    this.chooser = undefined
    this.playback.stop()
    this.versionReply?.()
    clearInterval(this.polling)
    const helper = this.helper
    this.helper = undefined
    this.available = false
    this.pulseSince = 0
    this.probeSince = undefined
    if (helper?.stdin.writable) helper.stdin.end('reset\n')
  }
  fail() {
    // Exit and pipe errors can arrive before the last buffered stdout lines.
    if (this.failed) return
    this.failed = true
    this.stop()
    this.returnPending = false
    this.allow = this.shareDrag = this.directDrag = this.fileDrag = false
    this.link.enabled = false
    this.link.disconnect()
    this.release()
    this.changed()
    if (this.parked) this.warn('Move the shared window back from the bottom right.')
  }
  get bounds() {
    return this.monitor.bounds
  }
  get monitor() {
    return screen.getAllDisplays().find((d) => d.id === this.display) ?? screen.getPrimaryDisplay()
  }
  write(s: string) {
    if (s === 'return' || s === 'unpark' || s.startsWith('target ')) this.playback.stop()
    if (this.failed || !this.helper?.stdin.writable) return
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
  detect([x, y, down, id, wx, wy, width, height, zoomed, moveSize]: number[]) {
    if (
      !this.link.online ||
      (!this.allow && !this.shareDrag && !this.fileDrag && !this.viewerId()) ||
      this.portal ||
      this.receiving ||
      (this.busy() && !this.fileDrag && !this.viewerId() && !this.canOfferWindow())
    )
      return
    const p = mac ? { x, y } : screen.screenToDipPoint({ x, y })
    if (!this.shareDrag && !this.fileDrag && !this.viewerId()) return this.cross(p, !!down)
    const monitor = this.monitor
    const scale = monitor.scaleFactor
    const wasReady = this.drag.ready
    const viewer = this.viewerId(id)
    const drop = this.drag.sample(
      {
        point: p,
        down: !!down,
        id,
        origin: { x: wx, y: wy },
        grab: { x: (x - wx) / (mac ? 1 : scale), y: (y - wy) / (mac ? 1 : scale) },
        width,
        height,
        scale: mac ? 1 : scale,
        zoomed: mac
          ? fillsWorkArea({ x: wx, y: wy, width, height }, monitor.workArea)
          : zoomed === 1,
        moveSize: !mac && moveSize === 1,
        title: (!!viewer || this.canOfferWindow()) && y >= wy && y - wy <= (mac ? 64 : 64 * scale),
      },
      monitor.bounds,
      this.side,
      this.peerDisplay,
      this.alignment,
      !mac,
      viewer,
    )
    if (wasReady !== this.drag.ready) this.dragHint(this.drag.ready, id)
    if (this.fileDrag) {
      const zone = this.fileEdge.sample(
        p,
        !!down && !this.drag.moving,
        monitor.bounds,
        this.side,
        this.peerDisplay,
        this.alignment,
      )
      this.dropZone(zone, !down)
    }
    if (drop && (viewer || this.canOfferWindow())) {
      this.crossing.reset(true)
      this.cooldown = Date.now() + 800
      this.offer(drop)
    } else this.cross(p, !!down)
  }
  cross(p: Point, down: boolean, now = performance.now()) {
    if (Date.now() < this.cooldown) return
    const b = this.bounds
    const t =
      !this.busy() && this.allow && this.remote && edge(p, b, this.side)
        ? onSeam(p, b, this.remote, this.side, this.alignment)
        : undefined
    if (!this.crossing.sample(t !== undefined, down, now) || t === undefined) return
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
      if (this.portal !== w) return
      const panel = w.getContentBounds()
      const rect = mac ? panel : screen.dipToScreenRect(w, panel)
      const id = w.id
      this.recenterTiming = { samples: 0, pauses: 0, peak: 0 }
      this.tracking = {
        id,
        source: mac ? b : screen.dipToScreenRect(null, b),
        stop: this.schedule(() => this.sample()),
        pendingSince: performance.now(),
        actions: [],
      }
      this.link.send('enter', this.pos)
      if (this.portal === w)
        this.write(
          [
            'track',
            id,
            Math.round(rect.x + rect.width / 2),
            Math.round(rect.y + rect.height / 2),
            Math.floor(rect.width / 3),
            Math.floor(rect.height / 3),
          ].join(' '),
        )
    })
    const stop = () => {
      if (this.portal === w) this.release()
    }
    w.on('blur', stop)
    w.on('closed', stop)
    w.webContents.on('render-process-gone', stop)
    this.changed()
  }
  // Windows JS intervals can round 4 ms up to 16 ms. Ask the helper for
  // one tick at a time, shared by the mutually exclusive send/receive paths.
  private requestPulse() {
    if (!this.tick || this.pulseSince) return
    this.pulseSince = performance.now()
    this.write('pulse')
  }
  private schedule: typeof everyTick = (run, stepMs = 4) => {
    let last = performance.now()
    const tick = () => {
      const now = performance.now()
      const elapsed = now - last
      last = now
      run(elapsed)
    }
    if (!this.nativeTimer) return everyTick(tick, stepMs)
    this.tick = tick
    this.requestPulse()
    return () => {
      if (this.tick === tick) this.tick = undefined
    }
  }
  private sample() {
    const tracking = this.tracking
    if (!tracking) return
    // One outstanding read bounds latency when the helper or main thread stalls.
    if (tracking.pendingSince) {
      this.expireSample(tracking.pendingSince)
      return
    }
    tracking.pendingSince = performance.now()
    this.write('sample ' + tracking.id)
  }
  private expireSample(sent: number) {
    if (performance.now() - sent <= 500) return false
    this.release()
    this.warn('Pointer tracking stopped responding. Control returned to this computer.')
    return true
  }
  private motion([id, dx, dy, recentered]: number[]) {
    const tracking = this.tracking
    if (!tracking || id !== tracking.id || !tracking.pendingSince) return
    // A delayed reply can run before the watchdog after a main-thread stall.
    if (this.expireSample(tracking.pendingSince)) return
    tracking.pendingSince = 0
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return this.release()
    if (dx || dy) {
      const { move, returning } = desktopStep(this.pos, dx, dy, tracking.source, this.side)
      this.pos = { x: move.x, y: move.y }
      if (returning && this.returnPosition() !== undefined) return this.release()
      const now = performance.now()
      const interval = tracking.lastMove === undefined ? 0 : now - tracking.lastMove
      // Zero-motion polls do not end a pause. Compare with the receiver's
      // source-pause counters over the same range of intervals.
      const stats = this.recenterTiming
      if (stats && tracking.afterRecenter && interval > 0 && interval < 500) {
        stats.samples++
        if (interval >= 40) stats.pauses++
        stats.peak = Math.max(stats.peak, Math.round(interval))
      }
      tracking.afterRecenter = recentered === 1
      tracking.lastMove = now
      this.link.send('desktop', { ...move, interval })
    }
    for (const a of tracking.actions) {
      if (this.tracking !== tracking) return
      this.link.send('desktop', a.type === 'key' ? a : { ...a, ...this.pos })
    }
    tracking.actions.length = 0
  }
  forward(a: Action) {
    if (!this.portal || !this.remote) return
    if (a.type === 'reset') return this.release()
    const tracking = this.tracking
    if (!tracking || a.type === 'move') return
    if (tracking.actions.length >= 64) return this.release()
    tracking.actions.push(a)
    this.sample()
  }
  advertise() {
    const { width, height } = this.bounds
    this.link.send('layout', {
      width,
      height,
      scale: this.monitor.scaleFactor,
      side: this.side,
      alignment: this.alignment,
      revision: this.revision,
    })
    this.link.send('display', this.allow ? { width, height } : null)
  }
  receive(op: string, data: any) {
    if (op === 'layout' && validLayout(data)) {
      const { width, height, scale, side, alignment } = data
      this.peerDisplay = { width, height, scale, side, alignment }
      const change = this.link.peer && peerArrangement(this, data, this.link.id, this.link.peer.id)
      if (change) {
        this.release()
        Object.assign(this, change)
        this.layoutChanged()
        this.advertise()
      }
      this.changed()
    }
    if (op === 'display') {
      this.remote =
        data && [data.width, data.height].every((n) => Number.isInteger(n) && n > 0 && n <= 32768)
          ? { width: data.width, height: data.height, x: 0, y: 0 }
          : undefined
      if (!this.remote) this.release()
      this.changed()
    }
    if (op === 'leave') this.release(false)
    if (op === 'enter') {
      if (this.receiving) return
      if (
        !this.allow ||
        this.busy() ||
        this.portal ||
        !data ||
        !command({ type: 'move', button: 0, x: data.x, y: data.y }, false, mac)
      )
        return this.link.send('leave')
      this.receiving = true
      this.fileEdge.reset()
      this.dropZone()
      this.pointer?.cancel()
      this.pointer = new DesktopPointer(
        data,
        this.bounds,
        ({ x, y }) => this.input({ type: 'move', button: 0, x, y }),
        this.schedule,
        mac ? 2 : 4,
      )
      this.pointerTiming = this.pointer.timing
      this.target(0)
      this.input({ type: 'move', button: 0, x: data.x, y: data.y })
      this.changed()
    }
    if (op === 'desktop' && this.allow && this.receiving && this.pointer) {
      const cmd = command(data, !!this.link.peer?.mac, mac)
      if (!cmd) return
      if (data.type === 'move') return this.pointer.move(data)
      if (data.type === 'reset') return this.release()
      this.pointer.flush()
      if (this.receiving) this.write(cmd)
    }
  }
  returnPosition() {
    const t = vertical(this.side) ? this.pos.y : this.pos.x
    return this.remote ? across(t, this.remote, this.bounds, this.side, this.alignment) : t
  }
  release(notify = true) {
    this.fileEdge.reset()
    this.dropZone()
    // A remote pointer can still be sitting on our seam after the peer returns.
    // A time delay alone would hand control back without any physical movement.
    this.crossing.reset(this.receiving)
    this.tracking?.stop()
    this.tracking = undefined
    this.pointer?.cancel()
    this.pointer = undefined
    const w = this.portal
    this.portal = undefined
    if (w || this.receiving) {
      if (notify) this.link.send('leave')
      this.write('reset')
      this.receiving = false
      if (w && !w.isDestroyed()) {
        w.destroy()
        const b = this.bounds
        const p = entry(this.side, this.returnPosition() ?? 0.5)
        this.warp({ x: b.x + 8 + p.x * (b.width - 16), y: b.y + 8 + p.y * (b.height - 16) })
      }
      this.changed()
    }
    if (this.drag.ready) this.dragHint(false)
    this.drag.cancel()
    this.cooldown = Date.now() + 1000
  }
}
export const inputWarning =
  'Click inside the viewer to focus the shared window. If blocked, return it and check permissions.'
