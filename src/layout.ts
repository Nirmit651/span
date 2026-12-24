import { unit, sides, type Point, type Rect, type Side } from './input.ts'

export const alignments = ['full', 'start', 'center', 'end'] as const
export type Alignment = (typeof alignments)[number]
type Size = Pick<Rect, 'width' | 'height'>
export type Layout = Size & { scale: number; side: Side; alignment: Alignment }

export function validLayout(value: any): value is Layout {
  return (
    !!value &&
    [value.width, value.height].every((n) => Number.isInteger(n) && n > 0 && n <= 32768) &&
    Number.isFinite(value.scale) &&
    value.scale > 0 &&
    value.scale <= 16 &&
    sides.includes(value.side) &&
    alignments.includes(value.alignment)
  )
}
export const vertical = (side: Side) => side === 'left' || side === 'right'
export function placement(start: Point, end: Point, area: Rect): Side | undefined {
  if (Math.hypot(end.x - start.x, end.y - start.y) < 5 || !area.width || !area.height) return
  const x = (end.x - area.x) / area.width - 0.5
  const y = (end.y - area.y) / area.height - 0.5
  return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : y < 0 ? 'top' : 'bottom'
}
function offset(from: number, to: number, alignment: Alignment) {
  return (from - to) * (alignment === 'start' ? 0 : alignment === 'end' ? 1 : 0.5)
}
// Swap from and to to map the return trip through the same intersection.
export function across(t: number, from: Size, to: Size, side: Side, alignment: Alignment) {
  const axis = vertical(side) ? 'height' : 'width'
  const dest =
    alignment === 'full' ? t : (t * from[axis] - offset(from[axis], to[axis], alignment)) / to[axis]
  return dest >= 0 && dest <= 1 ? dest : undefined
}
export function onSeam(point: Point, local: Rect, remote: Size, side: Side, alignment: Alignment) {
  const t = vertical(side) ? (point.y - local.y) / local.height : (point.x - local.x) / local.width
  return across(t, local, remote, side, alignment)
}
export function diagram(local: Size, remote: Size, side: Side, alignment: Alignment): [Rect, Rect] {
  const a = { ...local, x: 0, y: 0 }
  const b = { ...remote, x: 0, y: 0 }
  if (vertical(side)) {
    b.x = side === 'right' ? local.width : -remote.width
    b.y = offset(local.height, remote.height, alignment)
  } else {
    b.x = offset(local.width, remote.width, alignment)
    b.y = side === 'bottom' ? local.height : -remote.height
  }
  const x = Math.min(0, b.x),
    y = Math.min(0, b.y)
  a.x -= x
  a.y -= y
  b.x -= x
  b.y -= y
  return [a, b]
}

// Require a fresh entry after a local drag ends at the edge. A held drag must
// never unexpectedly focus the desktop controller or send an unmatched release.
export class EdgeDwell {
  private samples = 0
  private waitForExit = false
  reset(waitForExit = false) {
    this.samples = 0
    this.waitForExit = waitForExit
  }
  sample(atEdge: boolean, down: boolean) {
    if (!atEdge) this.reset()
    if (down && atEdge) this.waitForExit = true
    if (!atEdge || this.waitForExit || ++this.samples < 8) return false
    this.reset()
    return true
  }
}

// Native deltas and the sending display use the same units (points on Mac,
// physical pixels on Windows). Conversion to the peer happens only at injection.
export function desktopStep(
  pos: Point,
  dx: number,
  dy: number,
  source: Size,
  side: Side,
  dest?: Size,
) {
  // Don't amplify tiny trackpad corrections on a larger display. Blend back
  // to proportional travel for a normal swipe without a speed discontinuity.
  const gain = unit((Math.hypot(dx, dy) - 1) / 5)
  const step = (d: number, from: number, to = from) =>
    d * (gain / from + (1 - gain) / Math.max(from, to))
  const x = pos.x + step(dx, source.width, dest?.width)
  const y = pos.y + step(dy, source.height, dest?.height)
  const returning =
    (side === 'right' && x < 0) ||
    (side === 'left' && x > 1) ||
    (side === 'top' && y > 1) ||
    (side === 'bottom' && y < 0)
  return { move: { type: 'move' as const, button: 0, x: unit(x), y: unit(y) }, returning }
}
