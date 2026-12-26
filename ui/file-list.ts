import type { FileRow } from '../src/files.ts'

const { call, send } = window.span
const button = (id: string) => document.getElementById(id) as HTMLButtonElement
const list = document.getElementById('fileRows')!
const out = button('out')
const selected = new Set<number>()
let anchor: number | undefined
let rows: FileRow[] = []
let hold: { start: PointerEvent; keys: number[]; accepted: boolean } | undefined

function incoming() {
  return rows.filter((r) => r.mode !== 'send')
}
function target() {
  return incoming()
    .filter((r) => !selected.size || selected.has(r.offerNumber))
    .map((r) => r.offerNumber)
}
function choose(key: number, e: MouseEvent, toggle = false) {
  const order = incoming().map((r) => r.offerNumber)
  const i = order.indexOf(key),
    from = order.indexOf(anchor ?? -1)
  const additive = e.ctrlKey || e.metaKey
  if (e.shiftKey && from !== -1) {
    if (!additive) selected.clear()
    for (const id of order.slice(Math.min(i, from), Math.max(i, from) + 1)) selected.add(id)
  } else {
    if (!toggle && !additive) selected.clear()
    if (selected.has(key)) selected.delete(key)
    else selected.add(key)
    anchor = key
  }
  paint()
}
function createRow(r: FileRow) {
  const key = r.offerNumber
  const el = document.createElement('div')
  el.className = 'fileRow'
  const check = document.createElement('input')
  check.type = 'checkbox'
  check.setAttribute('aria-label', 'Select ' + r.name)
  check.onclick = (e) => choose(key, e, true)
  const name = document.createElement('button')
  name.className = 'fileName text'
  const text = document.createElement('span')
  text.textContent = r.name
  name.title = r.name
  name.append(text)
  name.onclick = (e) => choose(key, e)
  const bar = document.createElement('progress')
  bar.setAttribute('aria-label', 'Progress for ' + r.name)
  const info = document.createElement('small')
  const clear = document.createElement('button')
  clear.className = 'text'
  clear.onclick = () => call('cancel', [key])
  check.hidden = name.disabled = r.mode === 'send'
  if (!check.hidden)
    el.oncontextmenu = (e) => {
      e.preventDefault()
      if (!selected.has(key)) {
        selected.clear()
        selected.add(key)
        anchor = key
        paint()
      }
      void call('fileMenu', target())
    }
  el.append(check, name, bar, info, clear)
  list.append(el)
  return { el, check, bar, info, clear }
}
const views = new Map<number, ReturnType<typeof createRow>>()
function paint() {
  const items = incoming()
  for (const r of rows) {
    const id = r.offerNumber
    const { el, check } = views.get(id)!
    check.checked = selected.has(id)
    el.classList.toggle('selected', check.checked)
  }
  document.getElementById('fileActions')!.hidden = !items.length
  const all = button('selectFiles')
  all.hidden = items.length < 2
  all.textContent = selected.size ? 'Deselect (' + selected.size + ')' : 'Select all'
  const keys = hold?.keys ?? target()
  const scope = items.filter((r) => keys.includes(r.offerNumber))
  const ready = scope.every((r) => r.mode === 'ready')
  const offered = scope.some((r) => r.mode === 'offer' && !r.queued)
  const group = keys.length > 1 ? (keys.length === items.length ? ' all' : ' ' + keys.length) : ''
  button('copyFiles').hidden = !ready
  button('copyFiles').textContent = 'Copy' + group
  button('accept').hidden = !offered
  button('accept').textContent = 'Receive' + group
  button('receiveCopy').hidden = ready
  button('receiveCopy').textContent = 'Receive & copy' + group
  out.classList.toggle('primary', ready)
  out.draggable = ready && !hold
  out.hidden = !ready && !offered && !hold
  out.textContent = hold?.accepted
    ? ready
      ? 'Move to drop'
      : 'Keep holding…'
    : ready
      ? group
        ? 'Drag' + group
        : 'Drag out'
      : group
        ? 'Drag' + group + ' to receive'
        : 'Drag to receive'
}

export function renderFiles(next: FileRow[]) {
  const alive = new Set(next.map((r) => r.offerNumber))
  if (hold?.keys.some((id) => !alive.has(id))) cancelHold()
  for (const [id, v] of views)
    if (!alive.has(id)) {
      selected.delete(id)
      views.delete(id)
      v.el.remove()
    }
  rows = next
  document.getElementById('transfer')!.hidden = !rows.length
  for (const r of rows) {
    const key = r.offerNumber
    if (!views.has(key)) views.set(key, createRow(r))
    const { info, clear, bar } = views.get(key)!
    const action = r.queued
      ? 'Queued'
      : { offer: 'Offered', ready: 'Ready', receive: 'Receiving', send: 'Sending' }[r.mode]
    const size =
      r.total >= 1048576
        ? (r.total / 1048576).toFixed(1) + ' MiB'
        : Math.ceil(r.total / 1024) + ' KiB'
    info.textContent = action + ' · ' + size
    clear.textContent =
      r.mode === 'ready' ? 'Clear' : r.mode === 'offer' && !r.queued ? 'Dismiss' : 'Cancel'
    clear.setAttribute('aria-label', clear.textContent + ' ' + r.name)
    bar.hidden = r.mode !== 'receive' && r.mode !== 'send'
    bar.value = r.done / (r.total || 1)
  }
  paint()
}

button('selectFiles').onclick = () => {
  if (selected.size) selected.clear()
  else for (const r of incoming()) selected.add(r.offerNumber)
  anchor = undefined
  paint()
}
for (const id of ['accept', 'receiveCopy', 'copyFiles'])
  button(id).onclick = () => call(id, target())
list.onkeydown = (e) => {
  if (!e.ctrlKey && !e.metaKey) return
  if (e.key.toLowerCase() === 'a') {
    e.preventDefault()
    selected.clear()
    button('selectFiles').click()
  } else if (e.key.toLowerCase() === 'c' && selected.size) {
    e.preventDefault()
    void call('receiveCopy', target())
  }
}
function cancelHold() {
  if (!hold) return
  const id = hold.start.pointerId
  hold = undefined
  if (out.hasPointerCapture(id)) out.releasePointerCapture(id)
  paint()
}
out.onpointerdown = (e) => {
  if (out.draggable || !e.isTrusted || !e.isPrimary || e.button !== 0) return
  e.preventDefault()
  out.setPointerCapture(e.pointerId)
  hold = { start: e, keys: target(), accepted: false }
}
out.onpointermove = (e) => {
  if (!hold || !e.isTrusted || hold.start.pointerId !== e.pointerId) return
  if (!out.hasPointerCapture(e.pointerId) || e.buttons !== 1 || !document.hasFocus())
    return cancelHold()
  if (!hold.accepted) {
    if (Math.hypot(e.clientX - hold.start.clientX, e.clientY - hold.start.clientY) < 4) return
    hold.accepted = true
    void call('accept', hold.keys)
  } else if (
    hold.keys.every((id) => rows.some((r) => r.offerNumber === id && r.mode === 'ready'))
  ) {
    const keys = hold.keys
    cancelHold()
    send('out', keys)
  }
}
out.onpointerup = out.onpointercancel = out.onlostpointercapture = cancelHold
window.addEventListener('blur', cancelHold)
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !hold) return
  if (hold.accepted)
    void call(
      'cancel',
      rows
        .filter((r) => hold!.keys.includes(r.offerNumber) && r.mode !== 'ready')
        .map((r) => r.offerNumber),
    )
  cancelHold()
})
out.ondragstart = (e) => {
  e.preventDefault()
  if (e.isTrusted && !hold && out.draggable) send('out', target())
}
