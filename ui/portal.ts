import { keyboardCode, KeyState } from '../src/input.ts'
const keyboard = new KeyState()
const dispatch = (data: unknown) => window.span.send('portal', data)
// Movement comes from the native cursor. The panel handles buttons, scrolling and keys.
window.onmousedown = window.onmouseup = (e) => dispatch({ type: e.type.slice(5), button: e.button })
window.onwheel = (e) => dispatch({ type: 'wheel', dx: e.deltaX, dy: e.deltaY })
window.oncontextmenu = (e) => e.preventDefault()
window.onkeydown = window.onkeyup = (e) => {
  e.preventDefault()
  if (keyboardCode(e) === 'Escape') dispatch({ type: 'reset' })
  else keyboard.handle(e, dispatch)
}
