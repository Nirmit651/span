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
  zoomed?: boolean
  moveSize?: boolean
  width: number
  height: number
}
export type Drop = {
  id: number
  origin: Point
  along: number
  snapped?: { width: number; height: number }
}

// Quartz reports geometry in points. macOS can leave a narrow margin around a filled window.
export function fillsWorkArea(window: Rect, area: Rect) {
  return (
    Math.abs(window.x - area.x) <= 10 &&
    Math.abs(window.y - area.y) <= 10 &&
    Math.abs(window.x + window.width - area.x - area.width) <= 10 &&
    Math.abs(window.y + window.height - area.y - area.height) <= 10
  )
}

// A file drag, a stationary window, or a drag pulled back from the edge must stay local.
export class WindowDrag {
  private start?: Probe
  private previous?: Point
  private moved = false
  private pressed = false
  private reached = false
  private outline = false
  private restoring = false
  lastResult = ''
  get ready() {
    return this.reached
  }
  get moving() {
    return this.moved || this.outline
  }
  get windowId() {
    return this.start?.id
  }

  cancel() {
    this.start = undefined
    this.previous = undefined
    this.moved = false
    this.pressed = false
    this.reached = false
    this.outline = false
    this.restoring = false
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
    // Restoring a maximized window changes its grab offset. Reset the origin
    // and require fresh motion. Only Windows supplies evidence of staged restores.
    if (
      down &&
      start &&
      ((start.zoomed && !p.zoomed) ||
        (windows && (start.zoomed || this.restoring) && p.moveSize)) &&
      p.title &&
      start.id === id &&
      p.scale === start.scale &&
      resized &&
      !this.moved
    ) {
      this.start = p
      this.previous = undefined
      this.restoring = true
      this.reached = this.outline = false
      return
    }
    // A Windows Snap resize is valid only after observing the same moving title bar at the edge.
    const snapped = windows && resized && !down && this.reached && atEdge
    if (!start || start.id !== id || (resized && !snapped) || start.scale !== p.scale) {
      if (start && (this.moving || p.moveSize || atEdge))
        this.lastResult =
          start.id !== id
            ? 'Lost the original window. Try dragging its title bar again.'
            : 'Window size changed. Restore it first, then drag again.'
      this.cancel()
      this.pressed = down
      return
    }
    const dx = (origin.x - start.origin.x) / start.scale
    const dy = (origin.y - start.origin.y) / start.scale
    const travel = side === 'right' ? dx : side === 'left' ? -dx : side === 'bottom' ? dy : -dy
    // Windows may show just an outline until release. The OS move/size
    // signal alone never grants a share: require matching final displacement
    // and an unchanged frame size, or a previously proven ordinary drag.
    const pointerTravel =
      side === 'right'
        ? point.x - start.point.x
        : side === 'left'
          ? start.point.x - point.x
          : side === 'bottom'
            ? point.y - start.point.y
            : start.point.y - point.y
    if (windows && down && p.moveSize && pointerTravel >= 24) this.outline = true
    // The native frame can trail the cursor by one poll during a fast drag.
    // Accept that evidence while held, never on release or after reanchoring.
    const follows = (at: Point) =>
      Math.hypot(at.x - start.point.x - dx, at.y - start.point.y - dy) < 20
    const matching =
      travel >= 24 &&
      (follows(point) ||
        (down && p.title && pointerTravel >= 24 && this.previous && follows(this.previous)))
    this.previous = point
    if (matching && (down || (windows && this.outline && !resized))) {
      this.moved = true
      this.restoring = false
    }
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
    if (atEdge || returning || this.moving) {
      if (eligible && along !== undefined) this.lastResult = 'Window drop detected.'
      else if (!atEdge) this.lastResult = 'Release closer to the paired edge, within 24 px.'
      else if (along === undefined)
        this.lastResult = 'Drop inside the aligned part of the two displays.'
      else
        this.lastResult =
          'Could not confirm window movement. Drag farther by the title bar before releasing.'
    }
    this.cancel()
    if (!eligible || along === undefined) return
    const drop: Drop = { id, origin: start.origin, along }
    if (snapped) drop.snapped = { width: start.width, height: start.height }
    return drop
  }
}

export function viewerBounds(
  area: Rect,
  side: Side,
  along: number,
  existing?: Rect,
  occupied: Rect[] = [],
): Rect {
  const display = area
  // Use the wider free strip without moving or resizing the first viewer.
  if (existing && existing.y < area.y + area.height && existing.y + existing.height > area.y) {
    const left = existing.x - area.x
    const right = area.width - left - existing.width
    const free = Math.max(left, right)
    if (free >= 460 && free < area.width) {
      area = { ...area, x: left >= right ? area.x : area.x + area.width - free, width: free }
      side = left >= right ? 'right' : 'left'
    }
  }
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
  const rect = { x: Math.round(area.x + x), y: Math.round(area.y + y), width, height }
  if (existing && Math.abs(rect.x - existing.x) < 40 && Math.abs(rect.y - existing.y) < 40) {
    rect.x = x < (area.width - width) / 2 ? area.x + area.width - width : area.x
    if (Math.abs(rect.x - existing.x) < 40) {
      rect.height = Math.max(260, height - 48)
      rect.y = y < 40 ? area.y + area.height - rect.height : area.y
    }
  }
  // Cascade additional arrivals without moving the user's existing viewers.
  if (
    occupied.length > 1 &&
    occupied.some((r) => Math.abs(r.x - rect.x) < 40 && Math.abs(r.y - rect.y) < 40)
  ) {
    for (let offset = 0; offset <= display.height - 260; offset += 44) {
      const y = display.y + offset
      if (occupied.every((r) => Math.abs(r.y - y) >= 40)) {
        rect.y = y
        rect.height = Math.min(height, display.height - offset)
        break
      }
    }
  }
  return rect
}

// A primary press alone cannot identify a file. Offer a target only after
// a drag toward the seam. The OS drop event supplies the actual files.
export class FileEdge {
  private start?: Point
  private zone?: Rect
  reset() {
    this.start = this.zone = undefined
  }
  sample(
    p: Point,
    down: boolean,
    bounds: Rect,
    side: Side,
    remote?: Layout,
    alignment: Layout['alignment'] = 'full',
  ) {
    if (
      !down ||
      !remote ||
      p.x < bounds.x ||
      p.y < bounds.y ||
      p.x >= bounds.x + bounds.width ||
      p.y >= bounds.y + bounds.height
    ) {
      this.reset()
      return
    }
    const gap = (q: Point) =>
      side === 'right'
        ? bounds.x + bounds.width - q.x
        : side === 'left'
          ? q.x - bounds.x
          : side === 'bottom'
            ? bounds.y + bounds.height - q.y
            : q.y - bounds.y
    const start = (this.start ??= p)
    // A diagonal drag may enter the aligned part only at the very end.
    // Keep its starting point, but never display a target outside the seam.
    if (onSeam(p, bounds, remote, side, alignment) === undefined) {
      this.zone = undefined
      return
    }
    if (this.zone) {
      const { x, y, width, height } = this.zone
      if (p.x >= x - 12 && p.x < x + width + 12 && p.y >= y - 12 && p.y < y + height + 12)
        return this.zone
      this.zone = undefined
    }
    // Let the OS enter the drop box before the pointer hits the screen limit.
    const approach = vertical(side) ? 96 : 60
    if (gap(p) > approach || gap(start) - gap(p) < 24) return
    const width = Math.min(168, bounds.width),
      height = Math.min(84, bounds.height)
    const x =
      side === 'left'
        ? bounds.x
        : side === 'right'
          ? bounds.x + bounds.width - width
          : Math.min(bounds.x + bounds.width - width, Math.max(bounds.x, p.x - width / 2))
    const y =
      side === 'top'
        ? bounds.y
        : side === 'bottom'
          ? bounds.y + bounds.height - height
          : Math.min(bounds.y + bounds.height - height, Math.max(bounds.y, p.y - height / 2))
    return (this.zone = { x: Math.round(x), y: Math.round(y), width, height })
  }
}
