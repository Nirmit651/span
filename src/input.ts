export type Rect = { x: number; y: number; width: number; height: number }
export type Point = { x: number; y: number }
export type Action =
  | { type: 'move' | 'down' | 'up'; x: number; y: number; button: number }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { type: 'key'; code: string; down: boolean }
  | { type: 'reset' }

export function locate(p: Point, box: Rect, w: number, h: number, clamp = false) {
  if (!w || !h || !box.width || !box.height) return
  const scale = Math.min(box.width / w, box.height / h)
  const x = (p.x - box.x - box.width / 2) / (w * scale) + 0.5
  const y = (p.y - box.y - box.height / 2) / (h * scale) + 0.5
  if (!clamp && (x < 0 || y < 0 || x > 1 || y > 1)) return
  return { x: unit(x), y: unit(y) }
}
export const unit = (x: number) => Math.min(1, Math.max(0, x))

export function viewerPointer(
  type: 'down' | 'move' | 'up',
  event: Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons'>,
  captured: boolean,
  box: Rect,
  width: number,
  height: number,
) {
  // Only a drag that began inside the picture may continue into its margins.
  const dragging = captured && type !== 'down'
  if (!dragging && (type === 'up' || (type === 'move' && event.buttons))) return
  return locate({ x: event.clientX, y: event.clientY }, box, width, height, dragging)
}

export function isEditShortcut(code: string, primary: boolean) {
  return primary && /^Key[ACVXYZ]$/.test(code)
}

export function canForwardInput(
  sender: boolean,
  enabled: boolean,
  focused: boolean,
  action: Action,
) {
  return !sender && enabled && (focused || action?.type === 'reset')
}

// Sizes are in the viewer's logical pixels. Only the source knows its native scale.
export function resizeCommand(size: unknown) {
  if (!Array.isArray(size) || size.length !== 2 || !size.every(Number.isSafeInteger)) return
  const [w, h] = size
  if (w >= 320 && w <= 4096 && h >= 180 && h <= 2160) return 'resize ' + w + ' ' + h
}

// DOM physical codes in US keyboard order. Translate the primary shortcut modifier.
const codes = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => 'Key' + c),
  ...'0123456789'.split('').map((c) => 'Digit' + c),
  'Enter',
  'Escape',
  'Backspace',
  'Tab',
  'Space',
  'Minus',
  'Equal',
  'BracketLeft',
  'BracketRight',
  'Backslash',
  'Semicolon',
  'Quote',
  'Backquote',
  'Comma',
  'Period',
  'Slash',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ShiftLeft',
  'AltLeft',
  'ControlLeft',
  'MetaLeft',
]
const macKeys = [
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6, 29,
  18, 19, 20, 21, 23, 22, 26, 28, 25, 36, 53, 51, 48, 49, 27, 24, 33, 30, 42, 41, 39, 50, 43, 47,
  44, 123, 124, 126, 125, 117, 115, 119, 116, 121, 56, 58, 59, 55,
]
const winKeys = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').map((c) => c.charCodeAt(0)),
  13,
  27,
  8,
  9,
  32,
  189,
  187,
  219,
  221,
  220,
  186,
  222,
  192,
  188,
  190,
  191,
  37,
  39,
  38,
  40,
  46,
  36,
  35,
  33,
  34,
  16,
  18,
  17,
  91,
]
export function keyNumber(code: string, fromMac: boolean, toMac: boolean) {
  code = code.replace(/^(Control|Meta|Alt|Shift)Right$/, '$1Left')
  if (fromMac !== toMac) {
    if (code === 'ControlLeft') code = 'MetaLeft'
    else if (code === 'MetaLeft') code = 'ControlLeft'
  }
  return (toMac ? macKeys : winKeys)[codes.indexOf(code)]
}
const modifiers = {
  metaKey: 'MetaLeft',
  ctrlKey: 'ControlLeft',
  shiftKey: 'ShiftLeft',
  altKey: 'AltLeft',
} as const
// Some virtual keyboards supply a logical key without a hardware scan code.
export function keyboardCode(e: Pick<KeyboardEvent, 'code' | 'key'>) {
  if (e.code && e.code !== 'Unidentified') return e.code
  const key = e.key
  if (!key) return ''
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase()
  if (/^[0-9]$/.test(key)) return 'Digit' + key
  if (key === ' ') return 'Space'
  if (/^(Control|Shift|Alt|Meta)$/.test(key)) return key + 'Left'
  return codes.includes(key) ? key : ''
}
// A viewer can gain focus mid-shortcut. The first event then has flags but no modifier keydown.
export class KeyState {
  held = new Set<string>()
  private pressed = new Set<string>()
  reset() {
    this.held.clear()
    this.pressed.clear()
  }
  handle(
    e: Pick<KeyboardEvent, 'type' | 'code' | 'key' | keyof typeof modifiers | 'repeat'>,
    emit: (a: Action) => void,
  ) {
    const down = e.type === 'keydown'
    const code = keyboardCode(e).replace(/^(Control|Meta|Alt|Shift)Right$/, '$1Left')
    if (!codes.includes(code)) return
    // A key held through blur or a pause must be pressed again before it can repeat.
    if (down && e.repeat && !this.pressed.has(code)) return
    if (down) this.pressed.add(code)
    else this.pressed.delete(code)
    const key = (code: string, down: boolean) => emit({ type: 'key', code, down })
    const temporary: string[] = []
    for (const prop of Object.keys(modifiers) as (keyof typeof modifiers)[]) {
      const mod = modifiers[prop]
      if (code === mod) {
        if (down) this.held.add(mod)
        else this.held.delete(mod)
        key(mod, down)
        return
      }
      if (!e[prop] && this.held.delete(mod)) key(mod, false)
      if (down && e[prop] && !this.held.has(mod)) temporary.push(mod)
    }
    for (const mod of temporary) key(mod, true)
    key(code, down)
    // macOS may suppress the non-modifier keyup of a Command shortcut.
    if (down && (e.metaKey || temporary.length)) key(code, false)
    for (const mod of temporary.reverse()) key(mod, false)
  }
}
export function command(a: Action, fromMac: boolean, toMac: boolean): string | undefined {
  if (!a || typeof a !== 'object') return
  if (a.type === 'reset') return 'reset'
  if (a.type === 'key') {
    if (typeof a.code !== 'string' || typeof a.down !== 'boolean') return
    const k = keyNumber(a.code, fromMac, toMac)
    if (k !== undefined) return 'key ' + k + ' ' + Number(a.down)
    return
  }
  if (![a.x, a.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return
  const point = ' ' + a.x + ' ' + a.y
  // Older desktop controllers sent movement without a button. Native helpers
  // track held buttons themselves. Never infer a missing button on a press.
  if (a.type === 'move' && a.button === undefined) return 'move' + point + ' 0'
  if (a.type === 'wheel') {
    if ([a.dx, a.dy].every((n) => Number.isFinite(n) && Math.abs(n) <= 4096))
      return 'wheel' + point + ' ' + Math.round(a.dx) + ' ' + Math.round(a.dy)
  } else if (['move', 'up', 'down'].includes(a.type) && [0, 1, 2].includes(a.button))
    return a.type + point + ' ' + a.button
}

export function usesMediaPort(sdp: string, port: number) {
  const candidates = [...sdp.matchAll(/^a=candidate:\S+ \d+ udp \d+ \S+ (\d+) typ host/gim)]
  return candidates.length > 0 && candidates.every((m) => Number(m[1]) === port)
}

// Strip interface addresses on send. On receive substitute only the authenticated
// TLS peer's IPv4 address, including when paired with an older mDNS client.
export function directSDP(sdp: string, ip = '0.0.0.0') {
  return sdp
    .split(/\r\n|\r|\n/)
    .map((line) => {
      if (/^a=remote-candidates:/i.test(line)) return null
      if (/^(o=|c=|a=rtcp:)/.test(line))
        return line.replace(/IN IP[46] \S+$/, 'IN IP4 ' + (line.startsWith('o=') ? '0.0.0.0' : ip))
      if (!/^a=candidate:/i.test(line)) return line
      if (!/^a=candidate:[a-z0-9+/]+ [12] udp [0-9]+ [^\s]+ [0-9]{1,5} typ host(?: |$)/i.test(line))
        return null
      const fields = line.split(' ')
      if (fields[4].includes(':')) return null
      fields[4] = ip
      return fields.slice(0, 8).join(' ')
    })
    .filter((line) => line !== null)
    .join('\r\n')
}

export type Side = 'left' | 'right' | 'top' | 'bottom'
export const sides: Side[] = ['left', 'right', 'top', 'bottom']
export const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const
export function edge(p: Point, b: Rect, side: Side) {
  if (p.x < b.x || p.y < b.y || p.x >= b.x + b.width || p.y >= b.y + b.height) return false
  return side === 'left'
    ? p.x <= b.x + 1
    : side === 'right'
      ? p.x >= b.x + b.width - 2
      : side === 'top'
        ? p.y <= b.y + 1
        : p.y >= b.y + b.height - 2
}
export function entry(side: Side, t: number) {
  return {
    x: side === 'left' ? 0 : side === 'right' ? 1 : unit(t),
    y: side === 'top' ? 0 : side === 'bottom' ? 1 : unit(t),
  }
}
