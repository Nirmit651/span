import { type Point, type Rect, type Side } from './input.ts'
import { onSeam, vertical, type Layout } from './layout.ts'

export type Probe = {
  point: Point
  down: boolean
  id: number
  origin: Point
  grab?: Point
  scale: number
  title: boolean
  width: number
  height: number
}
export type Drop = {
  id: number
  origin: Point
  along: number
  snapped?: { width: number; height: number }
}

// A file drag, a stationary window, or a drag pulled back from the edge must stay local.
export class WindowDrag {
  private start?: Probe
  private moved = false
  private pressed = false
  private reached = false
  get ready() {
    return this.reached
  }

  cancel() {
    this.start = undefined
    this.moved = false
    this.pressed = false
    this.reached = false
  }

  sample(
    p: Probe,
    bounds: Rect,
    side: Side,
    remote?: Layout,
    alignment: Layout['alignment'] = 'full',
    windows = false,
    viewerId = 0,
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
    const gap =
      side === 'right'
        ? bounds.x + bounds.width - point.x
        : side === 'left'
          ? point.x - bounds.x
          : side === 'bottom'
            ? bounds.y + bounds.height - point.y
            : point.y - bounds.y
    // Allow a deliberate drop just before the OS tiling preview. Cursor crossing stays narrow.
    const aligned = vertical(side)
      ? point.y >= bounds.y && point.y < bounds.y + bounds.height
      : point.x >= bounds.x && point.x < bounds.x + bounds.width
    const atEdge = aligned && gap >= 0 && gap <= 24
    const resized = start && (start.width !== p.width || start.height !== p.height)
    // A Windows Snap resize is valid only after observing the same moving title bar at the edge.
    const snapped = windows && resized && !down && this.reached && atEdge
    if (!start || start.id !== id || (resized && !snapped) || start.scale !== p.scale) {
      this.cancel()
      this.pressed = down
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
    // Only a local viewer can return early. Never widen the sharing zone for other apps.
    const size = (vertical(side) ? start.width : start.height) / start.scale
    const threshold = Math.max(48, Math.min(160, size / 4))
    const grab = vertical(side) ? start.grab?.x : start.grab?.y
    const overhang =
      grab === undefined ? 0 : side === 'right' || side === 'bottom' ? size - grab : grab
    const returning =
      id === viewerId && aligned && gap >= 0 && travel >= threshold && overhang - gap >= threshold
    const along = onSeam(point, bounds, remote ?? bounds, side, alignment)
    const eligible = snapped || (this.moved && travel >= 24 && (atEdge || returning))
    if (down) {
      this.reached = eligible && along !== undefined
      return
    }
    this.cancel()
    if (!eligible || along === undefined) return
    const drop: Drop = { id, origin: start.origin, along }
    if (snapped) drop.snapped = { width: start.width, height: start.height }
    return drop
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
