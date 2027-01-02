import { validLimit } from './capacity.ts'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { nativePath } from './native-path.ts'

type Display = Pick<Electron.Display, 'id' | 'bounds' | 'scaleFactor'>
type Phase = 'starting' | 'moving' | 'playing' | 'returning' | 'closing'
type Live = {
  child: ChildProcessWithoutNullStreams
  before: Display[]
  id?: number
  virtual?: boolean
  limit: number
  members: Set<Playback>
  keepReady: boolean
  preparing?: NodeJS.Timeout
  closing?: NodeJS.Timeout
}

// Each input helper returns its own window before releasing the shared display.
export class Playback {
  private pool: { live?: Live }
  private slot: number
  private timer?: NodeJS.Timeout
  private state?: Phase
  private retryCorner = false
  private write: (line: string) => void
  private warn: (message: string) => void
  private changed: () => void
  unavailable = () => {}
  constructor(
    write: (line: string) => void,
    warn: (message: string) => void,
    changed: () => void,
    first?: Playback,
    slot = first ? 1 : 0,
  ) {
    this.write = write
    this.warn = warn
    this.changed = changed
    this.pool = first?.pool ?? {}
    this.slot = slot
  }
  get phase() {
    return this.state
  }
  get standby() {
    const s = this.pool.live
    if (s?.keepReady) return s.virtual ? 'ready' : 'preparing'
  }
  // A return acknowledgement only means the window is back. The shared
  // display helper still has to restore the desktop before the app exits.
  whenClosed() {
    const child = this.pool.live?.child
    if (child) return new Promise<void>((resolve) => child.once('close', () => resolve()))
  }
  physical(d: Display) {
    const live = this.pool.live
    return !live || live.before.some((old) => old.id === d.id)
  }
  expected(displays: Display[]) {
    const s = this.pool.live
    if (!s) return false
    const extra = displays.filter((d) => !this.physical(d))
    if (extra.length > 1 || (s.id !== undefined && extra.some((d) => d.id !== s.id))) return false
    if (s.virtual && extra.length) s.id = extra[0].id
    if (
      !extra.length &&
      ((s.keepReady && s.id !== undefined) || [...s.members].some((m) => m.state === 'playing'))
    )
      return false
    return s.before.every((old) =>
      displays.some(
        (d) =>
          d.id === old.id &&
          d.scaleFactor === old.scaleFactor &&
          d.bounds.x === old.bounds.x &&
          d.bounds.y === old.bounds.y &&
          d.bounds.width === old.bounds.width &&
          d.bounds.height === old.bounds.height,
      ),
    )
  }
  // A Windows drag session may keep the display, without occupying a window slot.
  prepare(before: Display[], limit: number, launch?: () => ChildProcessWithoutNullStreams) {
    this.acquire(before, launch, limit, true)
  }
  releaseStandby() {
    const s = this.pool.live
    if (!s?.keepReady) return
    s.keepReady = false
    clearTimeout(s.preparing)
    if (!s.members.size) this.close(s)
  }
  start(before: Display[], launch?: () => ChildProcessWithoutNullStreams, limit = 2) {
    this.acquire(before, launch, limit, false)
  }
  private acquire(
    before: Display[],
    launch: (() => ChildProcessWithoutNullStreams) | undefined,
    limit: number,
    prepare: boolean,
  ) {
    if (
      (!prepare && this.state) ||
      !before.length ||
      !validLimit(limit) ||
      !Number.isInteger(this.slot) ||
      this.slot < 0 ||
      this.slot >= limit
    )
      return
    const existing = this.pool.live
    if (existing) {
      if (
        existing.closing ||
        !this.expected(before) ||
        existing.limit !== limit ||
        (!prepare && [...existing.members].some((m) => m.slot === this.slot))
      ) {
        this.warn(
          'Sharing in place. Try moving this window from Settings after the display settles.',
        )
        return
      }
      if (prepare) this.hold(existing)
      else this.join(existing)
      return
    }
    let child: ChildProcessWithoutNullStreams
    try {
      child = launch
        ? launch()
        : spawn(
            nativePath(process.platform === 'win32' ? 'input.exe' : 'playback-display'),
            ['--temporary'],
            { windowsHide: true },
          )
    } catch {
      if (!prepare) this.unavailable()
      this.warn('Could not start the playback display. Normal window sharing is still available.')
      return
    }
    const s: Live = { child, before, limit, members: new Set(), keepReady: false }
    this.pool.live = s
    const failed = (safe = true) => {
      if (this.pool.live !== s || s.closing) return
      this.releaseStandby()
      for (const member of [...s.members]) {
        const pending = member.state === 'starting'
        member.stop()
        if (pending && safe) member.unavailable()
      }
      this.warn(
        process.platform === 'win32'
          ? 'Temporary display unavailable. Enable one MikeTheTech virtual monitor and disconnect it in Windows Display settings.'
          : 'Playback display unavailable. Check “Displays have separate Spaces” and turn off mirroring, or use normal sharing.',
      )
    }
    child.stdin.on('error', () => failed(false))
    child.on('error', () => failed())
    child.on('close', (code) => {
      if (this.pool.live !== s) return
      const restored = code === 0 || code === 1
      failed(restored)
      if (process.platform === 'win32' && code === 2)
        this.warn(
          'Check the virtual monitor in Windows Display settings. Span could not safely disconnect it.',
        )
      clearTimeout(s.closing)
      this.pool.live = undefined
      if (!s.members.size) this.changed()
      for (const member of s.members) {
        clearTimeout(member.timer)
        member.state = undefined
        // Corner parking requires the physical screen to be rightmost again.
        if (restored && member.retryCorner) member.unavailable()
        member.retryCorner = false
        member.changed()
      }
      s.members.clear()
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('error', () => failed(false))
    lines.on('line', (line) => {
      if (this.pool.live !== s || s.closing || s.id !== undefined || s.virtual) return
      if (line === 'ready virtual') {
        s.virtual = true
        clearTimeout(s.preparing)
        if (s.keepReady) this.changed()
        for (const member of s.members) member.move(s)
        return
      }
      if (s.keepReady) return failed()
      const id = Number(/^ready ([1-9][0-9]{0,9})$/.exec(line)?.[1])
      if (!Number.isInteger(id) || id > 0xffffffff || before.some((d) => d.id === id))
        return failed()
      s.id = id
      for (const member of s.members) member.move(s)
    })
    if (prepare) this.hold(s)
    else this.join(s)
  }
  private hold(s: Live) {
    if (s.keepReady) return
    s.keepReady = true
    if (!s.virtual)
      s.preparing = setTimeout(() => {
        if (this.pool.live !== s || !s.keepReady || s.virtual) return
        this.releaseStandby()
        this.warn('The virtual display did not start in time. Try sharing again after it closes.')
      }, 7500)
  }
  private join(s: Live) {
    s.members.add(this)
    this.state = 'starting'
    this.timer = setTimeout(() => {
      const pending = this.state === 'starting'
      this.stop()
      this.retryCorner = pending && !!s.closing
      this.warn('The window could not move to the playback display in time.')
    }, 7500)
    if (s.id !== undefined || s.virtual) this.move(s)
  }
  private move(s: Live) {
    if (this.state !== 'starting') return
    this.state = 'moving'
    this.write(s.virtual ? 'playbackvirtual ' + this.slot : 'playback ' + s.id + ' ' + this.slot)
  }
  reply(line: string) {
    if (line === 'playing' && this.state === 'moving') {
      clearTimeout(this.timer)
      this.state = 'playing'
      this.changed()
    }
    if (line === 'playbackfailed' && this.state === 'moving') {
      // A window can reject its new bounds even when the prepared display is healthy.
      const s = this.pool.live
      this.stop()
      this.retryCorner = !!s?.virtual && !s.keepReady && s.members.size === 1
      this.warn('Could not move this window. Restore it, exit full screen or reduce its size.')
    }
    if (line === 'playbackend' && this.state === 'returning') this.release()
  }
  stop() {
    this.retryCorner = false
    if (!this.state || this.state === 'closing' || this.state === 'returning') return
    if (this.state === 'starting') return this.release()
    clearTimeout(this.timer)
    this.state = 'returning'
    this.timer = setTimeout(() => {
      this.retryCorner = false
      this.releaseStandby()
      this.release()
    }, 2500)
    this.write('endplayback')
  }
  private release() {
    const s = this.pool.live
    if (!s?.members.has(this) || s.closing) return
    clearTimeout(this.timer)
    if (s.members.size > 1 || s.keepReady) {
      s.members.delete(this)
      this.state = undefined
      this.changed()
      return
    }
    this.state = 'closing'
    this.close(s)
  }
  private close(s: Live) {
    // Windows may still be inside a display change. Allow time to undo it on EOF.
    s.closing = setTimeout(
      () => s.child.kill('SIGKILL'),
      process.platform === 'win32' ? 15000 : 2000,
    )
    if (s.virtual) s.child.stdin.end('release\n')
    else s.child.stdin.end()
  }
}
