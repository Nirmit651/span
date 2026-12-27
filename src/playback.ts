import { validLimit } from './capacity.ts'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

type Display = Pick<Electron.Display, 'id' | 'bounds' | 'scaleFactor'>
type Phase = 'starting' | 'moving' | 'playing' | 'returning' | 'closing'
type Live = {
  child: ChildProcessWithoutNullStreams
  before: Display[]
  id?: number
  limit: number
  members: Set<Playback>
  closing?: NodeJS.Timeout
}

// One display process for all windows. Each input helper owns its own AX
// reference and must return that window before releasing its display slot.
export class Playback {
  private pool: { live?: Live }
  private slot: number
  private timer?: NodeJS.Timeout
  private state?: Phase
  private write: (line: string) => void
  private warn: (message: string) => void
  private changed: () => void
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
  physical(d: Display) {
    const live = this.pool.live
    return !live || live.before.some((old) => old.id === d.id)
  }
  expected(displays: Display[]) {
    const s = this.pool.live
    if (!s) return false
    const extra = displays.filter((d) => !this.physical(d))
    if (extra.length > 1 || (s.id && extra.some((d) => d.id !== s.id))) return false
    if (!extra.length && [...s.members].some((m) => m.state === 'playing')) return false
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
  start(before: Display[], launch?: () => ChildProcessWithoutNullStreams, limit = 2) {
    if (
      this.state ||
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
        [...existing.members].some((m) => m.slot === this.slot)
      ) {
        this.warn(
          'Sharing in place. Try moving this window from Settings after the display settles.',
        )
        return
      }
      this.join(existing)
      return
    }
    let child: ChildProcessWithoutNullStreams
    try {
      child = launch ? launch() : spawn(join(__dirname, 'playback-display'), ['--temporary'])
    } catch {
      this.warn('Could not start the playback display. Normal window sharing is still available.')
      return
    }
    const s: Live = { child, before, limit, members: new Set() }
    this.pool.live = s
    const failed = () => {
      if (this.pool.live !== s || s.closing) return
      for (const member of [...s.members]) member.stop()
      this.warn(
        'Playback display unavailable. Check “Displays have separate Spaces” and turn off mirroring, or use normal sharing.',
      )
    }
    child.stdin.on('error', failed)
    child.on('error', failed)
    child.on('close', () => {
      if (this.pool.live !== s) return
      failed()
      clearTimeout(s.closing)
      this.pool.live = undefined
      for (const member of s.members) {
        clearTimeout(member.timer)
        member.state = undefined
        member.changed()
      }
      s.members.clear()
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('error', failed)
    lines.on('line', (line) => {
      if (this.pool.live !== s || s.closing || s.id) return
      const id = Number(/^ready ([1-9][0-9]{0,9})$/.exec(line)?.[1])
      if (!Number.isInteger(id) || id > 0xffffffff || before.some((d) => d.id === id))
        return failed()
      s.id = id
      for (const member of s.members) member.move(id)
    })
    this.join(s)
  }
  private join(s: Live) {
    s.members.add(this)
    this.state = 'starting'
    this.timer = setTimeout(() => {
      this.stop()
      this.warn('The window could not move to the playback display in time. Sharing in place.')
    }, 7500)
    if (s.id) this.move(s.id)
  }
  private move(id: number) {
    if (this.state !== 'starting') return
    this.state = 'moving'
    this.write('playback ' + id + ' ' + this.slot)
  }
  reply(line: string) {
    if (line === 'playing' && this.state === 'moving') {
      clearTimeout(this.timer)
      this.state = 'playing'
      this.changed()
    }
    if (line === 'playbackfailed' && this.state === 'moving') {
      this.stop()
      this.warn('Could not move this window. Restore it, exit full screen or reduce its size.')
    }
    if (line === 'playbackend' && this.state === 'returning') this.release()
  }
  stop() {
    if (!this.state || this.state === 'closing' || this.state === 'returning') return
    if (this.state === 'starting') return this.release()
    clearTimeout(this.timer)
    this.state = 'returning'
    this.timer = setTimeout(() => this.release(), 2500)
    this.write('endplayback')
  }
  private release() {
    const s = this.pool.live
    if (!s?.members.has(this) || s.closing) return
    clearTimeout(this.timer)
    if (s.members.size > 1) {
      s.members.delete(this)
      this.state = undefined
      this.changed()
      return
    }
    this.state = 'closing'
    s.closing = setTimeout(() => s.child.kill('SIGKILL'), 2000)
    s.child.stdin.end()
  }
}
