import { diagram, vertical, placement, type Layout } from '../src/layout.ts'
import { opposite, type Side } from '../src/input.ts'
const $ = (id: string) => document.getElementById(id)!
const label = (id: string, text: string) => ($(id).textContent = text)
const hide = (id: string, hidden: boolean) => ($(id).hidden = hidden)
const field = (id: string) => $(id) as HTMLInputElement
const { call, send, listen, drop } = window.span
const screens = $('screens'),
  peerScreen = $('peerScreen')
let local: Layout | undefined, remote: Layout | undefined
function drawScreens(side = local?.side) {
  if (!local || !remote || !side) return
  const [a, b] = diagram(local, remote, side, local.alignment)
  const width = Math.max(a.x + a.width, b.x + b.width),
    height = Math.max(a.y + a.height, b.y + b.height)
  const scale = Math.min((screens.clientWidth - 22) / width, (screens.clientHeight - 22) / height)
  if (scale <= 0) return
  for (const [i, box] of [a, b].entries()) {
    Object.assign((i ? peerScreen : $('localScreen')).style, {
      width: box.width * scale + 'px',
      height: box.height * scale + 'px',
      left: (screens.clientWidth - width * scale) / 2 + box.x * scale + 'px',
      top: (screens.clientHeight - height * scale) / 2 + box.y * scale + 'px',
    })
  }
}
new ResizeObserver(() => drawScreens()).observe(screens)
let dragSide: Side | undefined
let press: PointerEvent | undefined
peerScreen.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return
  press = e
}
// The preview moves the tile away from the pointer. Follow the release across the whole window.
window.onpointermove = (e) => {
  if (!press || e.pointerId !== press.pointerId) return
  dragSide = placement(press, e, screens.getBoundingClientRect())
  drawScreens(dragSide)
}
window.onpointerup = (e) => {
  if (!press || e.pointerId !== press.pointerId) return
  const side = placement(press, e, screens.getBoundingClientRect())
  cancelPlacement()
  if (side && side !== local?.side) void call('side', side)
}
function cancelPlacement() {
  if (!press) return
  press = undefined
  dragSide = undefined
  drawScreens()
}
window.onblur = window.onpointercancel = cancelPlacement
let code = '',
  displayKey = '',
  devicesKey = ''
const nameOf = (p: any) => (p.mac ? 'Mac' : 'Windows PC') + ' · ' + p.ip
function render(s: any) {
  code = s.code
  hide('temporary', !s.temporary)
  hide('pair', s.online)
  hide('linked', !s.online)
  hide('match', !code)
  hide('devices', !!code)
  hide('warning', !s.warn)
  hide('forget', !s.trusted)
  label('warning', s.warn)
  label('code', code)
  label(
    'status',
    s.online
      ? 'Connected  ·  ' + nameOf(s.peer)
      : code
        ? 'Pairing'
        : s.enabled
          ? 'Searching nearby'
          : 'Disconnected',
  )
  $('status').classList.toggle('online', s.online)
  label('network', s.enabled ? 'Disconnect' : 'Reconnect')
  label('confirm', s.accepted ? 'Waiting for peer…' : 'Codes match')
  field('confirm').disabled = s.accepted
  const list = JSON.stringify([s.peers.map((p: any) => p.id + p.ip), s.trusted, s.enabled])
  if (list !== devicesKey) {
    devicesKey = list
    const box = $('devices')
    box.replaceChildren()
    if (!s.enabled) box.textContent = 'Discovery paused. Reconnect when you’re ready.'
    else if (s.trusted) box.textContent = 'Waiting for your trusted computer…'
    else if (!s.peers.length) box.textContent = 'Looking for Span on your network…'
    else
      for (const peer of s.peers) {
        const row = document.createElement('div'),
          b = document.createElement('button'),
          t = document.createElement('span')
        row.className = 'row'
        t.className = 'grow'
        t.textContent = nameOf(peer)
        b.textContent = 'Pair'
        b.onclick = () => call('connect', peer.id)
        row.append(t, b)
        box.append(row)
      }
  }
  label(
    'permissions',
    (s.mac
      ? 'Screen Recording ' +
        (s.screen ? 'available' : 'needed') +
        ' · Accessibility ' +
        (s.access ? 'available' : 'needed')
      : 'Input helper ' + (s.access ? 'available' : 'unavailable')) +
      ' · ' +
      (s.local.join(', ') || 'No private IPv4 network'),
  )
  label(
    'shortcut',
    s.shortcut ? 'Ctrl + Shift + F12 to release' : 'Shortcut unavailable • Control disabled',
  )
  if (!s.online) {
    cancelPlacement()
    closePicker()
    field('audio').checked = false
    return
  }
  const key = JSON.stringify(s.displays)
  if (displayKey !== key) {
    displayKey = key
    $('display').replaceChildren(
      ...s.displays.map(
        (d: any, i: number) =>
          new Option(
            (d.label || 'Display ' + (i + 1)) +
              ' · ' +
              d.width +
              '×' +
              d.height +
              ' @' +
              d.scale +
              '×',
            String(d.id),
          ),
      ),
    )
  }
  field('display').value = s.display
  field('side').value = s.side
  field('alignment').value = s.alignment
  const monitor = s.displays.find((d: any) => d.id === s.display)
  remote = s.peerDisplay
  local = monitor && { ...monitor, side: s.side, alignment: s.alignment }
  hide('arrangement', !local || !remote)
  if (local && remote) {
    const name = s.peer.mac ? 'Mac' : 'Windows'
    peerScreen.textContent = name
    const note =
      remote.side !== opposite[local.side] || remote.alignment !== local.alignment
        ? 'Set the other computer to ' + opposite[local.side] + ' with matching alignment.'
        : 'Drag the green display to change sides.'
    label(
      'layoutHint',
      name + ' · ' + remote.width + '×' + remote.height + ' @' + remote.scale + '×. ' + note,
    )
    drawScreens(dragSide)
  }
  const along = vertical(s.side)
  label('alignStart', along ? 'Align tops' : 'Align left edges')
  label('alignEnd', along ? 'Align bottoms' : 'Align right edges')
  for (const id of ['input', 'resize', 'control', 'drag', 'clip']) field(id).checked = s[id]
  field('resize').disabled = !s.access || !s.shortcut
  field('input').disabled = field('control').disabled = !s.access || !s.shortcut
  if (field('audio').disabled && !s.active) field('audio').checked = false
  field('audio').disabled = s.active
  label('session', s.status || 'Keep the original app open and visible.')
  label(
    'edge',
    s.incoming
      ? 'Peer is controlling this desktop.'
      : s.outgoing
        ? 'Controlling peer. Esc returns here.'
        : s.control && s.edgeReady
          ? 'Both edges enabled. Esc returns control.'
          : 'Enable on both computers. Choose opposite edges.',
  )
  hide('pick', s.active)
  hide('stop', !s.active)
  if (s.active) closePicker()
}
listen((op, s) => {
  if (op === 'state') render(s)
  if (op === 'metrics')
    label(
      'diagnostics',
      s.cpu +
        '% CPU · ' +
        s.mb +
        ' MiB working set' +
        (s.size
          ? ' · ' +
            s.codec +
            ' · ' +
            s.size +
            ' · ' +
            s.fps +
            ' fps · ' +
            s.mbps +
            ' Mbps · ' +
            (s.rtt ?? '–') +
            ' ms RTT · ' +
            s.dropped +
            ' dropped · ' +
            s.engine +
            (s.captureToDisplay !== undefined
              ? ' · ' + s.captureToDisplay + ' ms capture to display'
              : '') +
            (s.audioPackets !== undefined ? ' · ' + s.audioPackets + ' audio packets' : '')
          : ''),
    )
  if (op === 'transfer') {
    hide('transfer', !s)
    field('offerFiles').disabled = !!s
    if (!s) return
    hide('copyFiles', s.mode !== 'ready')
    hide('accept', s.mode !== 'offer')
    hide('out', s.mode !== 'ready')
    label('cancel', s.mode === 'ready' ? 'Clear' : 'Cancel')
    const action = (
      { offer: 'Offered', send: 'Sending', ready: 'Ready', receive: 'Receiving' } as Record<
        string,
        string
      >
    )[s.mode]
    label(
      'progress',
      action +
        ' · ' +
        s.name +
        ' · ' +
        s.count +
        ' entries · ' +
        (s.total / 1048576).toFixed(2) +
        ' MiB · ' +
        Math.round((s.done / (s.total || 1)) * 100) +
        '%',
    )
  }
})
for (const id of [
  'reject',
  'network',
  'forget',
  'stop',
  'fixture',
  'accept',
  'cancel',
  'offerFiles',
  'copyFiles',
])
  $(id).onclick = () => call(id)
$('confirm').onclick = () => call('confirm', code)
for (const id of ['input', 'resize', 'control', 'drag', 'clip'])
  $(id).onchange = () => call(id, field(id).checked)
$('side').onchange = () => call('side', field('side').value)
$('alignment').onchange = () => call('alignment', field('alignment').value)
$('display').onchange = () => call('display', Number(field('display').value))
let choices: { name: string; id: string }[] = []
let generation = 0
function closePicker() {
  generation++
  choices = []
  field('filter').value = ''
  $('windows').replaceChildren()
  hide('choices', true)
}
function filterChoices() {
  const query = field('filter').value.trim().toLowerCase()
  const matches = choices.filter((s) => s.name.toLowerCase().includes(query))
  const options = matches.map((s) => new Option(s.name || 'Untitled window', s.id))
  if (!query || matches.length !== 1)
    options.unshift(new Option(matches.length ? 'Select a window…' : 'No matching windows', ''))
  $('windows').replaceChildren(...options)
  field('share').disabled = !field('windows').value
}
$('windows').onchange = () => {
  field('share').disabled = !field('windows').value
}
$('filter').oninput = filterChoices
$('cancelPick').onclick = closePicker
$('pick').onclick = async () => {
  closePicker()
  const opened = generation
  const list = await call('pick')
  if (generation !== opened) return
  if (!list?.length)
    return label('session', 'No windows available. Check Screen Recording access and restart Span.')
  choices = list
  filterChoices()
  hide('choices', false)
  field('filter').focus()
}
$('share').onclick = () => {
  const chosen = choices.find((s) => s.id === field('windows').value)
  if (chosen) void call('share', { ...chosen, audio: field('audio').checked })
}
window.ondragover = window.ondrop = (e) => e.preventDefault()
$('drop').ondrop = (e) => {
  e.preventDefault()
  if (e.dataTransfer?.files.length) drop([...e.dataTransfer.files])
}
$('out').ondragstart = (e) => {
  e.preventDefault()
  send('out')
}
send('ready')
