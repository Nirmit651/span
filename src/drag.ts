import { edge, type Point, type Rect, type Side } from './input.ts'
import { onSeam, vertical, type Layout } from './layout.ts'

export type Probe = {
  point: Point
  down: boolean
  id: number
  origin: Point
  scale: number
  title: boolean
  width: number
  height: number
}
export type Drop = { id: number; origin: Point; along: number }

// A file drag, a stationary window, or a drag pulled back from the edge must stay local.
export class WindowDrag {
  private start?: Probe
  private moved = false
  private pressed = false

  cancel() {
    this.start = undefined
    this.moved = false
    this.pressed = false
  }

  sample(
    p: Probe,
    bounds: Rect,
    side: Side,
    remote?: Layout,
    alignment: Layout['alignment'] = 'full',
  ): Drop | undefined {
    const { point, origin, down, id } = p
    if (!this.pressed) {
      if (down) {
        this.pressed = true
        if (p.title && id > 0 && Number.isSafeInteger(id)) this.start = p
      }
      return
    }
    const start = this.start
    if (
      !start ||
      start.id !== id ||
      start.width !== p.width ||
      start.height !== p.height ||
      start.scale !== p.scale
    ) {
      this.start = undefined
      if (!down) this.cancel()
      return
    }
    const dx = (origin.x - start.origin.x) / start.scale
    const dy = (origin.y - start.origin.y) / start.scale
    const travel = side === 'right' ? dx : side === 'left' ? -dx : side === 'bottom' ? dy : -dy
    // Both the pointer and the window must travel together toward the configured edge.
    if (
      down &&
      travel >= 24 &&
      Math.hypot(point.x - start.point.x - dx, point.y - start.point.y - dy) < 20
    )
      this.moved = true
    if (down) return
    const eligible = this.moved && travel >= 24 && edge(point, bounds, side)
    this.cancel()
    if (!eligible) return
    const along = onSeam(point, bounds, remote ?? bounds, side, alignment)
    if (along === undefined) return
    return { id, origin: start.origin, along }
  }
}

export function viewerBounds(area: Rect, side: Side, along: number): Rect {
  const width = Math.min(1024, area.width),
    height = Math.min(630, area.height)
  const x = vertical(side)
    ? side === 'left'
      ? 0
      : area.width - width
    : Math.max(0, Math.min(area.width - width, along * area.width - width / 2))
  const y = vertical(side)
    ? Math.max(0, Math.min(area.height - height, along * area.height - 24))
    : side === 'top'
      ? 0
      : area.height - height
  return { x: Math.round(area.x + x), y: Math.round(area.y + y), width, height }
}
