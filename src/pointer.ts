import type { Point, Rect } from './input.ts'

export function everyTick(run: () => void) {
  const timer = setInterval(run, 4)
  return () => clearInterval(timer)
}

// A burst of absolute updates must not become a backlog. Only the most recent
// destination survives. Never extrapolate past it or animate clicks and keys.
export class DesktopPointer {
  private current: Point
  private destination: Point
  private size: Rect
  private emit: (p: Point) => void
  private stop?: () => void
  private schedule: typeof everyTick
  private steps = 0
  private timed = false
  constructor(start: Point, size: Rect, emit: (p: Point) => void, schedule = everyTick) {
    this.current = this.destination = start
    this.size = size
    this.emit = emit
    this.schedule = schedule
  }
  move({ x, y, interval }: Point & { interval?: number }) {
    const reversing =
      (x - this.current.x) * (this.destination.x - this.current.x) +
        (y - this.current.y) * (this.destination.y - this.current.y) <
      0
    this.destination = { x, y }
    const distance = Math.hypot(
      (x - this.current.x) * this.size.width,
      (y - this.current.y) * this.size.height,
    )
    this.timed = typeof interval === 'number' && interval > 0 && interval <= 32 && !reversing
    if (this.timed && interval !== undefined) {
      // Preserve elapsed source time across packet bursts, never a queue of positions.
      this.steps = Math.min(24, this.steps + interval / 4)
    } else {
      if (distance <= 2) return this.flush()
      this.steps = distance < 24 ? 2 : distance < 80 ? 3 : 4
    }
    // Keep the existing tick schedule on retarget, even during a busy swipe.
    this.stop ??= this.schedule(() => this.tick())
  }
  private tick() {
    // Catch up gradually, up to twice normal speed after a wireless stall.
    const advance = this.timed ? Math.min(2, 1 + Math.max(0, this.steps - 2) / 6) : 1
    // Don't schedule a whole extra tick for less than a millisecond of travel.
    if (this.steps <= advance + 0.25) return this.flush()
    const { x, y } = this.current
    this.current = {
      x: x + ((this.destination.x - x) * advance) / this.steps,
      y: y + ((this.destination.y - y) * advance) / this.steps,
    }
    this.steps -= advance
    this.emit(this.current)
  }
  flush() {
    this.stop?.()
    this.stop = undefined
    this.steps = 0
    if (this.current !== this.destination) {
      this.current = this.destination
      this.emit(this.current)
    }
  }
  cancel() {
    this.destination = this.current
    this.flush()
  }
}
