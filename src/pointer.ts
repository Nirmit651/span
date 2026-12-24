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
  constructor(start: Point, size: Rect, emit: (p: Point) => void, schedule = everyTick) {
    this.current = this.destination = start
    this.size = size
    this.emit = emit
    this.schedule = schedule
  }
  move({ x, y }: Point) {
    this.destination = { x, y }
    const distance = Math.hypot(
      (x - this.current.x) * this.size.width,
      (y - this.current.y) * this.size.height,
    )
    if (distance <= 2) return this.flush()
    this.steps = distance < 24 ? 2 : distance < 80 ? 3 : 4
    // Keep the existing tick schedule on retarget, even during a busy swipe.
    this.stop ??= this.schedule(() => this.tick())
  }
  private tick() {
    if (this.steps <= 1) return this.flush()
    const { x, y } = this.current
    this.current = {
      x: x + (this.destination.x - x) / this.steps,
      y: y + (this.destination.y - y) / this.steps,
    }
    this.steps--
    this.emit(this.current)
  }
  flush() {
    this.stop?.()
    this.stop = undefined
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
