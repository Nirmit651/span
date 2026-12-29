import type { Point, Rect } from './input.ts'

export function everyTick(run: (elapsed?: number) => void, stepMs = 4) {
  const timer = setInterval(run, stepMs)
  return () => clearInterval(timer)
}

type Segment = Point & { ticks: number }

// A delayed arc must follow the samples around it, even if its endpoints coincide.
export class DesktopPointer {
  readonly timing = { samples: 0, gaps: 0, peak: 0, pauses: 0, periodic: false }
  private lastArrival?: number
  private lastStall = -Infinity
  private repeats = 0
  private period = 0
  private current: Point
  private size: Rect
  private emit: (p: Point) => void
  private stop?: () => void
  private schedule: typeof everyTick
  private path: Segment[] = []
  private remaining = 0
  private timed = false
  private readonly stepMs: 2 | 4
  constructor(
    start: Point,
    size: Rect,
    emit: (p: Point) => void,
    schedule = everyTick,
    stepMs: 2 | 4 = 4,
  ) {
    this.stepMs = stepMs
    this.current = { x: start.x, y: start.y }
    this.size = size
    this.emit = emit
    this.schedule = schedule
  }
  move({ x, y, interval }: Point & { interval?: number }, now = performance.now()) {
    // Compare gaps, not absolute clocks. Keep only counts and the worst excess.
    if (
      this.lastArrival !== undefined &&
      typeof interval === 'number' &&
      interval > 0 &&
      interval < 500
    ) {
      const excess = now - this.lastArrival - interval
      this.timing.samples++
      if (interval >= 40) this.timing.pauses++
      if (excess > 20) this.timing.gaps++
      this.timing.peak = Math.max(this.timing.peak, Math.round(excess))
      // Infer the spacing from this connection. Diagnostics never affect motion.
      // Do not classify a user pausing between movements as a network stall.
      if (interval < 40 && excess >= 40) {
        const spacing = now - this.lastStall
        this.lastStall = now
        if (!Number.isFinite(spacing) || spacing < 100 || spacing > 2000) this.repeats = 0
        else if (
          !this.repeats ||
          Math.abs(spacing - this.period) > Math.max(10, this.period * 0.05)
        ) {
          this.period = spacing
          this.repeats = 1
        } else this.repeats++
        if (this.repeats >= 4) this.timing.periodic = true
      }
    }
    this.lastArrival = now
    let ticks: number
    const distance = Math.hypot(
      (x - this.current.x) * this.size.width,
      (y - this.current.y) * this.size.height,
    )
    if (typeof interval === 'number' && interval > 0 && interval <= 32) {
      // Keep fractional nudges subdivided even when the timer is late.
      this.timed = !!this.path.length || distance > 2
      ticks = interval / 4
      // A slow nudge shouldn't spend the whole gap since the previous move
      // in interpolation. Preserve queued paths and high-rate samples.
      if (!this.path.length) {
        if (distance <= 1) ticks = Math.min(ticks, 1)
        else if (interval >= 16) ticks = Math.min(ticks, Math.max(2, distance))
      }
    } else {
      // Legacy peers and the first move after a pause have no usable timing.
      this.timed = false
      this.remaining = this.path.length = 0
      ticks = distance <= 2 ? 0 : distance < 24 ? 2 : distance < 80 ? 3 : 4
    }
    // Compact an unusually large burst without snapping to its last sample.
    if (this.path.length === 48) {
      for (let i = 0; i < 24; i++) {
        const point = this.path[i * 2 + 1]
        point.ticks += this.path[i * 2].ticks
        this.path[i] = point
      }
      this.path.length = 24
    }
    this.path.push({ x, y, ticks })
    this.remaining += ticks
    if (!ticks) return this.flush()
    this.stop ??= this.schedule((elapsed) => this.tick(elapsed), this.stepMs)
  }
  private tick(elapsed: number = this.stepMs) {
    // Durations are expressed in 4 ms units. Subdivide only on the Mac receiver.
    // A Mac has twice as many ticks to follow a burst. Limit the speed jump
    // without slowing isolated corrections or waiting for a future sample.
    const mac = this.stepMs === 2
    const rate = this.timed
      ? Math.min(mac ? 1.75 : 2, 1 + Math.max(0, this.remaining - 2) / (mac ? 3 : 6))
      : 1
    // Avoid compressing a 100 ms Wi-Fi burst on top of the Mac's 1.75x
    // catch-up speed. Bound the full-speed part of recovery to 64 ms.
    const limit = mac ? 28 : 24
    if (this.remaining > limit) {
      for (const point of this.path) point.ticks *= limit / this.remaining
      this.remaining = limit
    }
    // A late timer used to add another full tick of lag to every sample.
    // Recover at most one missed tick, without multiplying burst catch-up.
    const elapsedSteps = this.timed ? Math.min(2, Math.max(1, elapsed / this.stepMs)) : 1
    let advance = (Math.max(rate, elapsedSteps) * this.stepMs) / 4
    if (this.remaining <= advance + this.stepMs / 16) return this.flush()
    this.remaining -= advance
    while (this.path[0].ticks <= advance) {
      const { x, y, ticks } = this.path.shift()!
      this.current = { x, y }
      advance -= ticks
    }
    const segment = this.path[0]
    const fraction = advance / segment.ticks
    segment.ticks -= advance
    const { x, y } = this.current
    this.current = {
      x: x + (segment.x - x) * fraction,
      y: y + (segment.y - y) * fraction,
    }
    this.emit(this.current)
  }
  flush() {
    const end = this.path.at(-1)
    this.cancel()
    if (end) {
      this.current = { x: end.x, y: end.y }
      this.emit(this.current)
    }
  }
  cancel() {
    this.stop?.()
    this.stop = undefined
    this.path.length = 0
    this.remaining = 0
  }
}
