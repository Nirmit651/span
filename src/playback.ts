import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

type Display = Pick<Electron.Display, 'id' | 'bounds' | 'scaleFactor'>
type Phase = 'starting' | 'moving' | 'playing' | 'returning' | 'closing'

// One temporary display per Mac. Keep the display alive until the input helper
// has moved the source home. No network message can choose a display ID.
export class Playback {
  private live?: {
    child: ChildProcessWithoutNullStreams
    before: Display[]
    id?: number
    phase: Phase
    timer?: NodeJS.Timeout
  }
  private write: (line: string) => void
  private warn: (message: string) => void
  private changed: () => void
  constructor(write: (line: string) => void, warn: (message: string) => void, changed: () => void) {
    this.write = write
    this.warn = warn
    this.changed = changed
  }
  get phase() {
    return this.live?.phase
  }
  physical(d: Display) {
    return !this.live || this.live.before.some((old) => old.id === d.id)
  }
  expected(displays: Display[]) {
    const s = this.live
    if (!s) return false
    const extra = displays.filter((d) => !this.physical(d))
    if (extra.length > 1 || (s.id && extra.some((d) => d.id !== s.id))) return false
    if (s.phase === 'playing' && !extra.length) return false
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
  start(
    before: Display[],
    launch = () => spawn(join(__dirname, 'playback-display'), ['--temporary']),
  ) {
    if (this.live || !before.length) return
    let child: ChildProcessWithoutNullStreams
    try {
      child = launch()
    } catch {
      this.warn('Could not start the playback display. Normal window sharing is still available.')
      return
    }
    const s: NonNullable<Playback['live']> = { child, before, phase: 'starting' }
    this.live = s
    const failed = () => {
      if (this.live !== s || s.phase === 'closing' || s.phase === 'returning') return
      this.stop()
      this.warn(
        'Playback display unavailable. Check “Displays have separate Spaces” and turn off mirroring, or use normal sharing.',
      )
    }
    child.stdin.on('error', failed)
    child.on('error', failed)
    child.on('close', () => {
      if (s !== this.live) return
      failed()
      clearTimeout(s.timer)
      this.live = undefined
      this.changed()
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('error', failed)
    lines.on('line', (line) => {
      if (s !== this.live || s.phase !== 'starting') return
      const id = Number(/^ready ([1-9][0-9]{0,9})$/.exec(line)?.[1])
      if (!Number.isInteger(id) || id > 0xffffffff || before.some((d) => d.id === id))
        return failed()
      s.id = id
      s.phase = 'moving'
      this.write('playback ' + id)
    })
    s.timer = setTimeout(failed, 7500)
    this.changed()
  }
  reply(line: string) {
    const s = this.live
    if (!s) return
    if (line === 'playing' && s.phase === 'moving') {
      clearTimeout(s.timer)
      s.phase = 'playing'
      this.changed()
    }
    if (line === 'playbackfailed' && s.phase === 'moving') {
      this.stop()
      this.warn('Could not move this window. Restore it, exit full screen or reduce its size.')
    }
    if (line === 'playbackend' && s.phase === 'returning') this.close()
  }
  stop() {
    const s = this.live
    if (!s || s.phase === 'closing' || s.phase === 'returning') return
    if (s.phase === 'starting') return this.close()
    clearTimeout(s.timer)
    s.phase = 'returning'
    this.write('endplayback')
    s.timer = setTimeout(() => this.close(), 2500)
    this.changed()
  }
  private close() {
    const s = this.live
    if (!s || s.phase === 'closing') return
    clearTimeout(s.timer)
    s.phase = 'closing'
    s.child.stdin.end()
    s.timer = setTimeout(() => s.child.kill('SIGKILL'), 2000)
    this.changed()
  }
}
