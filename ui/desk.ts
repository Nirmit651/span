import { diagram, vertical, placement, type Layout } from '../src/layout.ts'
import { opposite, type Side } from '../src/input.ts'
import { webAddress } from '../src/web-link.ts'
import { renderFiles } from './file-list.ts'
import { embeddedPng } from './image.ts'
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
const modal = (id: string) => $(id) as HTMLDialogElement
const picker = modal('picker')
let pickerPlacementHint = ''
for (const dialog of document.querySelectorAll('dialog')) {
  const button = ($('dismiss') as HTMLTemplateElement).content.firstElementChild!.cloneNode(
    true,
  ) as HTMLButtonElement
  button.onclick = () => dialog.close()
  dialog.append(button)
}
$('settings').onclick = () => modal('preferences').showModal()
$('quit').onclick = () => send('quit')
$('arrange').onclick = () => {
  modal('layout').showModal()
  drawScreens()
}
$('sendFiles').onclick = () => modal('filePicker').showModal()
const linkDialog = modal('linkDialog')
const address = field('linkAddress')
$('sendLink').onclick = () => {
  linkDialog.showModal()
  address.focus()
}
linkDialog.onclose = () => {
  address.value = ''
  label('linkError', '')
}
$('linkForm').onsubmit = async (e) => {
  e.preventDefault()
  const url = webAddress(address.value.trim())
  if (!url) return label('linkError', 'Enter an HTTP or HTTPS link without sign-in details.')
  if (await call('sendLink', url)) linkDialog.close()
  else label('linkError', 'Could not send. Check the connection and try again.')
}
window.addEventListener('keydown', (e) => {
  if (
    online &&
    (e.ctrlKey || e.metaKey) &&
    e.shiftKey &&
    e.code === 'KeyL' &&
    !document.querySelector('dialog[open]')
  ) {
    e.preventDefault()
    $('sendLink').click()
  }
})
let linkList = ''
function showLinks(links: [string, string][]) {
  const key = JSON.stringify(links)
  if (linkList === key) return
  linkList = key
  hide('links', !links.length)
  $('links').replaceChildren(
    ...links.map(([id, url]) => {
      const row = document.createElement('div')
      const text = document.createElement('span')
      text.textContent = url
      text.title = url
      row.append(text)
      for (const [op, name] of [
        ['openLink', 'Open'],
        ['dismissLink', 'Dismiss'],
      ]) {
        const action = document.createElement('button')
        action.className = op === 'openLink' ? 'small' : 'text'
        action.textContent = name
        action.onclick = () => call(op, id)
        row.append(action)
      }
      return row
    }),
  )
}
$('fixture').onclick = () => {
  modal('preferences').close()
  void call('fixture')
}
$('forget').onclick = () => {
  if (
    confirm('Forget this computer and its saved pairing and layout? You’ll need to pair again.')
  ) {
    modal('preferences').close()
    void call('forget')
  }
}
let code = '',
  displayKey = '',
  devicesKey = '',
  soundKey = '',
  session = '',
  adding = false,
  active = false,
  sending = false,
  online = false
let choices: { name: string; id: string }[] = []
let generation = 0

function machine(id: string, mac: boolean, name: string) {
  $(id).className = mac ? 'laptop' : 'desktop'
  $(id).querySelector('strong')!.textContent = name
}
let selectionId = -1
function render(s: any) {
  field('fileDrag').checked = s.fileDrag !== false
  field('saveDrops').checked = !!s.saveDrops
  field('saveDrops').disabled = !s.online || !!s.incoming || !!s.outgoing
  label(
    'fileDragLabel',
    'Drag files to the ' + (s.online ? s.side + ' edge of the screen' : 'paired screen edge'),
  )
  hide('explorerError', !s.explorerError)
  label('explorerError', s.explorerError || '')
  hide('explorerRow', s.explorer === undefined)
  hide('explorerHint', s.mac || !s.explorer)
  field('explorer').checked = !!s.explorer
  hide('finderHint', !s.mac)
  if (selectionId !== s.selectionId) {
    selectionId = s.selectionId
    hide('selection', !s.selection?.length)
    $('selection')
      .querySelector('ul')!
      .replaceChildren(
        ...(s.selection ?? []).map((path: string) => {
          const row = document.createElement('li')
          row.textContent = path
          return row
        }),
      )
    for (const op of ['sendSelection', 'clearSelection']) {
      const id = selectionId
      $(op).onclick = () => call(op, id)
    }
  }
  field('sendSelection').disabled = !s.online || s.incoming
  label(
    'sendSelection',
    s.online ? 'Offer to ' + (s.peer?.mac ? 'Mac' : 'Windows PC') : 'Pair first',
  )

  const mismatch = s.online && s.build && s.peer?.build !== s.build
  label(
    'build',
    'Build ' +
      (s.build || 'development') +
      (s.online ? ' · Peer ' + (s.peer?.build || 'older build') : ''),
  )
  hide('mismatch', !mismatch)
  code = s.code
  online = s.online
  showLinks(s.links ?? [])
  $('sendLink').title = (s.mac ? '⌘' : 'Ctrl+') + 'Shift+L'
  if (!online) linkDialog.close()
  const stateChanged = active !== s.active || sending !== s.sending || session !== (s.session ?? '')
  session = s.session ?? ''
  if (stateChanged) adding = false
  active = s.active
  sending = s.sending
  if (stateChanged || !online) {
    generation++
    picker.close()
    field('audio').value = 'local'
  }
  if (!online) {
    cancelPlacement()
    modal('layout').close()
    modal('filePicker').close()
  }
  hide('workspace', false)
  hide('temporary', !s.temporary)
  hide('pair', online)
  hide('linked', !online)
  hide('arrange', !online)
  hide('match', !code)
  hide('devices', !!code)
  hide('warning', !s.warn)
  hide('forget', !s.trusted)
  label('warning', s.warn)
  label('code', code)
  label(
    'status',
    online ? 'Connected' : code ? 'Pairing' : s.enabled ? 'Discovery on' : 'Disconnected',
  )
  $('status').classList.toggle('online', online)
  hide('network', !!s.helperFailed)
  $('network').querySelector('span')!.textContent = !s.enabled
    ? 'Reconnect'
    : online
      ? 'Disconnect'
      : 'Pause discovery'
  $('network').querySelector('svg')!.style.display = online ? '' : 'none'
  $('devicesView').classList.toggle('idle', !online)
  const stacked = online && !vertical(s.side)
  $('computers').classList.toggle('stacked', stacked)
  $('computers').style.flexDirection = stacked
    ? s.side === 'top'
      ? 'column-reverse'
      : 'column'
    : online && s.side === 'left'
      ? 'row-reverse'
      : 'row'
  machine('here', s.mac, s.mac ? 'This Mac' : 'This PC')
  const otherMac = s.peer?.mac ?? !s.mac
  const other = otherMac ? 'Mac' : 'Windows PC'
  hide('windowsDrivers', s.mac)
  label(
    'moveApp',
    'Move whole app to ' + other + ' only' + (s.mac ? ' (macOS 14.2+)' : ' (VB-CABLE)'),
  )
  machine('there', otherMac, online || code ? other : 'Other computer')
  label('confirm', s.accepted ? 'Waiting for confirmation…' : 'Codes match')
  field('confirm').disabled = s.accepted
  if (s.helperFailed) {
    label('pairTitle', 'Input helper stopped')
    label(
      'pairHint',
      'Span disconnected. Quit Span and check for security alerts before reopening.',
    )
  } else if (!online) {
    label(
      'pairTitle',
      code
        ? 'Do the codes match?'
        : !s.enabled
          ? 'Discovery paused'
          : s.trusted
            ? 'Waiting for your computer'
            : 'Connect your computers',
    )
    label(
      'pairHint',
      code
        ? 'Check all three groups on both computers before confirming.'
        : !s.enabled
          ? s.pausedByLock
            ? 'Discovery paused while locked. Unlock to reconnect to a trusted device.'
            : 'Reconnect to find nearby computers.'
          : 'Open Span on both computers on the same private network.',
    )
  }
  const list = JSON.stringify([s.peers.map((p: any) => p.id + p.ip), s.trusted, s.enabled])
  if (list !== devicesKey) {
    devicesKey = list
    const box = $('devices')
    box.replaceChildren()
    if (s.enabled && !s.trusted)
      for (const peer of s.peers) {
        const row = document.createElement('div'),
          b = document.createElement('button'),
          t = document.createElement('span')
        row.className = 'row'
        t.textContent = (peer.mac ? 'Mac' : 'Windows PC') + ' · ' + peer.ip
        b.textContent = 'Pair'
        b.className = 'primary'
        b.onclick = () => call('connect', peer.id)
        row.append(t, b)
        box.append(row)
      }
  }
  const access = !s.shortcut
    ? 'Release shortcut unavailable. Control is disabled.'
    : !s.access
      ? s.mac
        ? 'Enable Accessibility for Span in System Settings.'
        : 'Input helper unavailable.'
      : ''
  label(
    'permissions',
    s.mac
      ? 'Screen Recording ' +
          (s.screen ? 'available' : 'needed') +
          ' · Accessibility ' +
          (s.access ? 'available' : 'needed') +
          (s.screen && s.access
            ? ''
            : ' — Check Privacy & Security in System Settings, then restart Span.')
      : !online && !s.helperFailed
        ? 'Input helper starts after pairing.'
        : 'Input helper ' + (s.access ? 'available' : 'unavailable'),
  )
  label(
    'addresses',
    'Local · ' +
      (s.local.join(', ') || 'No private IPv4 network') +
      (online ? '　Remote · ' + s.peer.ip : ''),
  )
  hide('shortcut', !online || !s.shortcut)
  hide('noShortcut', !online || s.shortcut)
  const windows = s.windows ?? []
  const sent = windows.filter((w: { sending: boolean }) => w.sending ?? sending).length
  renderSound(online ? windows : [], s.mac ? 'This Mac' : 'This PC', other)
  hide('windowLimit', !online || !s.windowLimit)
  if (online && s.windowLimit)
    label(
      'windowLimit',
      windows.length +
        ' of ' +
        s.windowLimit +
        ' live windows' +
        (s.busy
          ? ' · Performance limited. More windows will be available when the computers recover.'
          : ''),
    )
  const sharing = online && sending
  const automatic = s.playbackBuild && s.playbackOnDrop !== false
  pickerPlacementHint =
    (!s.mac || s.playbackMonitor !== undefined) &&
    !access &&
    (automatic || s.moveAsideOnDrop !== false)
      ? automatic
        ? 'Span uses a temporary virtual monitor unless you allow resizing. If unavailable, Span tries the corner.'
        : s.playbackMonitor !== undefined
          ? 'Span moves the original to the selected extended display unless you allow resizing.'
          : 'Span moves the original to a corner unless you allow resizing. You can change this in Settings → Window placement.'
      : 'Keep the original open. Click in the viewer to focus it.'
  label(
    'moveAsideLabel',
    s.mac && !s.extraDisplays?.length ? 'After a window drop' : 'When sharing or dragging a window',
  )
  hide('moveAsideOnDropRow', automatic)
  const placement = $('moveAsideOnDrop') as HTMLSelectElement
  const monitors = s.extraDisplays ?? []
  const monitorKey = JSON.stringify(monitors)
  if (placement.dataset.monitors !== monitorKey) {
    placement.dataset.monitors = monitorKey
    placement.length = 2
    for (const d of monitors)
      placement.add(
        new Option(
          'Use ' + (d.label || 'extended display') + ' · ' + d.width + '×' + d.height,
          'display:' + d.id,
        ),
      )
  }
  placement.value =
    s.playbackMonitor !== undefined
      ? 'display:' + s.playbackMonitor
      : s.moveAsideOnDrop === false
        ? 'visible'
        : 'aside'
  hide('placementWindow', !sharing || windows.length < 2)
  label(
    'placementWindow',
    windows.find((w: { session: string }) => w.session === session)?.label ?? '',
  )
  hide('parkRow', !sharing || !!s.playback)
  field('park').checked = !!s.parked
  field('park').disabled = !sharing || !!access || s.resize || !!s.playback
  hide('playbackRow', !s.playbackBuild)
  label(
    'playbackLabel',
    s.mac
      ? 'Use a temporary display for window drops (beta)'
      : 'Use a temporary MikeTheTech virtual display (beta)',
  )
  field('playback').checked = automatic
  hide(
    'playbackNow',
    !automatic || !sharing || !!s.playback || !!access || s.resize || s.sourceHidden,
  )
  label('placementHint', placementHint(s, sharing, windows.length, access))
  hide('displaySetup', s.mac || !online || !s.playbackBuild || !!s.playback || !!s.standby)
  field('checkDisplay').disabled = !s.access
  label(
    'displayStatus',
    s.displayStatus === 'disconnected'
      ? 'One MikeTheTech monitor is disconnected and ready for temporary use.'
      : s.displayStatus === 'in-use'
        ? 'Already extended. Use it as an extended display or disconnect just the virtual monitor in Display settings for temporary use.'
        : s.displayStatus === 'unavailable'
          ? 'Span needs one enabled, non-primary MikeTheTech monitor. You can keep using the corner without a driver.'
          : '',
  )
  if (!online) return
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
        ? 'Waiting for matching settings. Update both apps if this persists.'
        : 'Drag the green display to arrange both computers.'
    label(
      'layoutHint',
      name + ' · ' + remote.width + '×' + remote.height + ' @' + remote.scale + '×. ' + note,
    )
    drawScreens(dragSide)
  }
  const along = vertical(s.side)
  label('alignStart', along ? 'Align tops' : 'Align left edges')
  label('alignEnd', along ? 'Align bottoms' : 'Align right edges')
  for (const id of ['control', 'drag', 'clip']) field(id).checked = s[id]
  const managing = sending && !adding
  if (managing) {
    field('input').checked = s.input
    field('resize').checked = s.resize
  }
  field('input').disabled = field('control').disabled = !!access
  field('resize').disabled = !!access || (managing && (s.parked || !!s.playback))
  label(
    'accessHint',
    access ||
      (managing && (s.parked || s.playback)
        ? 'Return the original in Settings → Window placement to allow resizing.'
        : ''),
  )
  label(
    'dragHint',
    sending
      ? s.canShare
        ? 'Drop another window at the ' + s.side + ' edge.'
        : s.busy && windows.length < s.windowLimit
          ? 'Performance limited. Wait for load to drop or return a window.'
          : 'Return a window before sharing another.'
      : active
        ? 'Drop the viewer at the ' +
          s.side +
          ' edge to return it.' +
          (s.canShare ? ' You can also share a local window.' : '')
        : s.directDrag
          ? 'Drop within 24 px of the ' + s.side + ' edge to share with control.'
          : 'Drop a title bar within 24 px of the ' + s.side + ' edge to offer a window.',
  )
  label(
    'edge',
    s.incoming
      ? other + ' is controlling this desktop.'
      : s.outgoing
        ? 'Controlling ' + other + '. Press Esc to return.'
        : access ||
          (s.control && !s.edgeReady
            ? 'Turn on keyboard and mouse on ' + other + ' too.'
            : active && !s.peer.duplex
              ? 'Update both apps to cross while sharing.'
              : active && s.control
                ? 'Cross at the paired edge. Window input pauses during desktop control.'
                : 'Allow full desktop control from the other computer.'),
  )
  label(
    'clipHint',
    !s.clip
      ? 'Sync text and images. Copied passwords may be shared.'
      : !s.remoteClip
        ? 'Enable on ' + other + ' too. Copies can include secrets.'
        : !s.clipStatus
          ? 'Starting clipboard…'
          : s.clipStatus === 'protected'
            ? 'Protected or unsupported clipboard. Copy plain text here to resume.'
            : s.clipStatus === 'received'
              ? 'Received from ' + other + '. Ready to paste.'
              : s.clipStatus === 'sent'
                ? 'Sent to ' + other + '.'
                : 'Ready. Copy text or an image on either computer.',
  )
  hide('session', !s.status)
  const menu = $('sessionList') as HTMLSelectElement
  hide('another', !active || !s.canShare)
  label('another', sent ? 'Share another' : 'Share a window')
  menu.hidden = windows.length < 2
  if (
    menu.value !== session ||
    menu.options.length !== windows.length ||
    windows.some((w: { session: string }, i: number) => menu.options[i].value !== w.session)
  ) {
    menu.replaceChildren(
      ...windows.map(
        (item: { label: string; session: string; sending: boolean }, i: number) =>
          new Option(
            (item.sending ? 'Sending ' : 'Receiving ') + (i + 1) + ' · ' + item.label,
            item.session,
          ),
      ),
    )
    menu.value = session
  }
  label(
    'sessionStatus',
    sent && sent < windows.length
      ? sent + ' sending · ' + (windows.length - sent) + ' receiving'
      : windows.length > 1
        ? s.status.replace('one window', windows.length + ' windows')
        : s.status || '',
  )
  $('pick').querySelector('span')!.textContent = sending
    ? 'Sharing controls'
    : active
      ? 'Show window'
      : 'Share a window'
}
type SoundRow = {
  label: string
  soundSession: string
  tabSound: boolean
  tabLive: boolean
  soundEnabled: boolean
  moveApp: boolean
  canMoveSound: boolean
  canShowChooser: boolean
  sourceHidden: boolean
}
function renderSound(windows: SoundRow[], here: string, other: string) {
  const rows = windows.filter((w) => w.soundSession)
  const key = JSON.stringify([rows, here, other])
  if (soundKey === key) return
  soundKey = key
  const list = $('windowSound')
  list.hidden = !rows.length
  list.replaceChildren()
  if (rows.length) {
    const heading = document.createElement('strong')
    heading.textContent = 'Play sound on'
    list.append(heading)
  }
  for (const w of rows) {
    const session = w.soundSession
    const row = document.createElement('div')
    const name = document.createElement('span')
    name.textContent = name.title = w.label
    name.dir = 'auto'
    row.append(name)
    const mode = w.tabSound ? 'tab' : w.moveApp ? 'move' : w.soundEnabled ? 'application' : 'local'
    const choose = (value: string) => {
      if (value === mode || (w.sourceHidden && value !== 'local')) return
      const op = value === 'tab' ? 'tabSound' : value === 'move' ? 'moveAppSound' : 'appSound'
      void call(op, { session, enabled: value !== 'local' })
    }
    // Browsers have a separate tab picker. Desktop players can switch in one click.
    if (!w.canMoveSound && !w.tabSound) {
      const choices = document.createElement('div')
      choices.className = 'soundChoices'
      choices.setAttribute('role', 'group')
      choices.setAttribute('aria-label', 'Play app sound for ' + w.label)
      for (const [value, text] of [
        ['local', here],
        ['move', other],
        ['application', 'Both'],
      ]) {
        const button = document.createElement('button')
        button.className = 'small'
        button.textContent = text
        button.setAttribute('aria-pressed', String(value === mode))
        button.disabled = w.sourceHidden && value !== 'local'
        button.onclick = () => choose(value)
        choices.append(button)
      }
      row.append(choices)
      list.append(row)
      continue
    }
    if (w.canShowChooser) {
      const show = document.createElement('button')
      show.className = 'small'
      show.textContent = 'Show picker'
      show.onclick = () => call('showChooser', { session, enabled: true })
      row.append(show)
    }
    const output = document.createElement('select')
    output.setAttribute('aria-label', 'Sound for ' + w.label)
    output.add(new Option('Play here', 'local'))
    if (w.canMoveSound)
      output.add(
        new Option(
          w.tabLive ? 'Tab → ' + other : w.tabSound ? 'Choosing tab…' : 'Move one tab…',
          'tab',
        ),
      )
    output.add(new Option('App → ' + other + ' only', 'move'))
    output.add(new Option('Whole app on both', 'application'))
    output.value = mode
    output.disabled = w.sourceHidden && !w.soundEnabled
    if (w.sourceHidden)
      for (const option of Array.from(output.options))
        option.disabled = !option.selected && option.value !== 'local'
    output.onchange = () => choose(output.value)
    row.append(output)
    list.append(row)
  }
}
function placementHint(s: any, sharing: boolean, count: number, access: string) {
  if (s.standby === 'preparing') return 'Connecting the virtual display for Window dragging…'
  if (
    s.standby === 'ready' &&
    sharing &&
    !s.parked &&
    !s.playback &&
    !s.resize &&
    !s.sourceHidden &&
    !access
  )
    return 'The virtual display is ready. This window is still on your desktop. Use the button below to move it.'
  if (s.standby === 'ready')
    return 'Virtual display ready. Turn off Window dragging to disconnect it after the last return. Turn off this setting to bring all originals back now.'
  if (s.playback)
    return s.playback === 'playing'
      ? count > 1
        ? 'Keep each video tab selected. Turn this off to bring the originals back.'
        : 'Keep the video tab selected. Turn this off to bring the window back.'
      : 'Updating the temporary display…'
  if (sharing && access) return access
  if (sharing && s.resize) return 'Turn off resizing in Sharing controls to move this window.'
  if (s.playbackBuild && s.playbackOnDrop !== false) {
    if (!s.mac)
      return s.parked
        ? 'The virtual monitor was unavailable. The original is in the corner.'
        : 'Set one MikeTheTech monitor to Disconnect this display in Windows. To avoid a blink with each share, choose Keep the virtual display ready when turning on Window dragging.'
    if (!sharing)
      return 'Drag a window across to keep its video playing while you switch desktops. Keep the video tab selected.'
    if (s.sourceHidden) return 'Ready for the next drop. The current window is hidden on the Mac.'
    return 'Ready for the next drop. This window is still on your Mac desktop.'
  }
  if (s.onDisplay)
    return 'The original is on the extended display. Turn off Move the original aside to return it.'
  if (s.playbackMonitor !== undefined && !s.parked)
    return 'New shares move to the selected display. Anyone viewing it can see the original. This choice lasts until disconnect or a display change.'
  if (!s.mac)
    return s.parked || (!sharing && s.moveAsideOnDrop !== false)
      ? s.playbackBuild
        ? 'Span restores minimized windows in the corner. To hide the corner, use the temporary display with the MikeTheTech driver or select an extended display below.'
        : 'Span restores minimized windows in the corner. To hide the corner, select an extended display below.'
      : 'Keep the window open and its video tab selected. Restore a minimized window to resume.'
  if (!sharing || !s.parked)
    return s.extraDisplays?.length
      ? 'Choose an extended display below to move new shares there. Anyone viewing that display can see the original.'
      : 'Keep the video tab selected. To move it off the main screen, connect an extended display in System Settings → Displays.'
  return 'The original may appear briefly for clicks. To show the app on all desktops, use Dock → Options → Assign To → All Desktops.'
}
listen((op, s) => {
  if (op === 'state') render(s)
  if (op === 'metrics') {
    hide('windowDrop', !s.windowDrop)
    if (s.windowDrop) label('windowDrop', 'Last window drag · ' + s.windowDrop)
    const r = s.recenter
    hide('recenterTiming', !r?.samples)
    if (r?.samples)
      label(
        'recenterTiming',
        `After recentering · ${r.pauses} of ${r.samples} intervals reached 40 ms · ${r.peak} ms longest`,
      )
    const p = s.pointer
    hide('pointerTiming', !p?.samples)
    if (p?.samples)
      label(
        'pointerTiming',
        `Pointer · ${p.samples} intervals · ${p.pauses} source pauses · ${p.gaps} arrival delays over 20 ms · ${p.peak} ms peak delay` +
          (p.periodic
            ? '. Delays recur at regular intervals. Check connection stability on both computers.'
            : ''),
      )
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
            (s.appSound ? ' · App sound · ' + s.appSound : '') +
            (s.tabPackets !== undefined ? ' · Buffered audio · ' + s.tabPackets + ' packets' : '') +
            (s.tabSignal ? ' · Audio signal ' + s.tabSignal : '') +
            (s.audioDrains !== undefined ? ' · Audio queue drains ' + s.audioDrains : '') +
            (s.lateAudioPackets ? ' · ' + s.lateAudioPackets + ' late audio packets skipped' : '') +
            (s.freezes
              ? ' · ' +
                s.freezes +
                ' freezes' +
                (s.frozenMs !== undefined ? ' (' + s.frozenMs + ' ms)' : '')
              : '') +
            (s.captureToDisplay !== undefined
              ? ' · ' + s.captureToDisplay + ' ms capture to display'
              : '') +
            (s.videoBufferMs !== undefined ? ' · ' + s.videoBufferMs + ' ms video buffer' : '') +
            (s.audioBufferMs !== undefined ? ' · ' + s.audioBufferMs + ' ms audio buffer' : '') +
            (s.playoutTargetMs
              ? ' · Target ' +
                s.requestedVideoMs +
                ' ms video' +
                (s.audioBufferMs !== undefined ? ' / ' + s.requestedAudioMs + ' ms audio' : '')
              : '') +
            (s.audioConcealments !== undefined
              ? ' · ' + s.audioConcealments + ' audio gaps concealed'
              : '') +
            (s.audioLost ? ' · ' + s.audioLost + ' audio packets lost' : '') +
            (s.videoJitterMs !== undefined ? ' · ' + s.videoJitterMs + ' ms video jitter' : '')
          : ''),
    )
  }
  if (op === 'transfer') renderFiles(s)
})
$('sessionList').onchange = () => call('selectWindow', { session: field('sessionList').value })
$('stop').onclick = () => call('stop', { session })
for (const id of ['reject', 'network']) $(id).onclick = () => call(id)
for (const id of ['offerFiles', 'browse'])
  $(id).onclick = () => {
    modal('filePicker').close()
    void call(id)
  }
$('confirm').onclick = () => call('confirm', code)
for (const id of ['control', 'drag', 'clip', 'fileDrag', 'saveDrops'])
  $(id).onchange = () => call(id, field(id).checked)
$('explorer').onchange = () => call('explorer', field('explorer').checked)
for (const op of ['checkDisplay', 'displaySettings']) $(op).onclick = () => call(op)
for (const op of ['driverGuide', 'cableGuide', 'volumeMixer']) {
  const button = field(op)
  button.onclick = () => {
    button.disabled = true
    // Windows can take several seconds to bring the external page forward.
    setTimeout(() => (button.disabled = false), 10000)
    void call(op)
  }
}
$('moveAsideOnDrop').onchange = () => {
  const value = field('moveAsideOnDrop').value
  return value.startsWith('display:')
    ? call('playbackMonitor', Number(value.slice(8)))
    : call('moveAsideOnDrop', value === 'aside')
}
$('playback').onchange = () =>
  call('playbackOnDrop', { session, enabled: field('playback').checked })
$('playbackNow').onclick = () => call('playbackNow', { session })
for (const id of ['input', 'resize', 'park'])
  $(id).onchange = () => {
    if (sending && !adding) void call(id, { session, enabled: field(id).checked })
  }
$('side').onchange = () => call('side', field('side').value)
$('alignment').onchange = () => call('alignment', field('alignment').value)
$('display').onchange = () => call('display', Number(field('display').value))
picker.onclose = () => {
  if (adding) {
    adding = false
    send('ready')
  }
  generation++
  choices = []
  field('filter').value = ''
  $('windows').replaceChildren()
  field('audio').value = 'local'
}
function filterChoices() {
  const query = field('filter').value.trim().toLowerCase()
  const matches = choices.filter((s) => s.name.toLowerCase().includes(query))
  const options = matches.map((s) => new Option(s.name || 'Untitled window', s.id))
  $('windows').replaceChildren(...options)
  const selection = $('windows') as HTMLSelectElement
  selection.selectedIndex = query && matches.length === 1 ? 0 : -1
  field('share').disabled = !selection.value
  label(
    'pickerHint',
    matches.length
      ? pickerPlacementHint
      : choices.length
        ? 'No match. Check the title or move the window to this desktop and reopen the picker.'
        : 'No windows available. Check screen capture permissions.',
  )
}
$('windows').onchange = () => {
  field('share').disabled = !field('windows').value
}
$('filter').oninput = filterChoices
$('pick').onclick = () => openPicker(false)
$('another').onclick = () => openPicker(true)
async function openPicker(another: boolean) {
  if (active && !sending && !another) return call('showViewer', { session })
  adding = another
  const managing = sending && !adding
  const opened = ++generation
  label('pickerTitle', managing ? 'Sharing controls' : 'Share a window')
  for (const id of ['choices', 'share', 'audioRow']) hide(id, managing)
  hide('stop', !managing)
  if (!managing) {
    for (const id of ['input', 'resize']) field(id).checked = false
    if (another) {
      field('resize').disabled = field('input').disabled
      label('accessHint', '')
    }
    field('share').disabled = true
    label('pickerHint', 'Finding windows…')
  }
  picker.showModal()
  if (managing) return
  field('filter').focus()
  const list = await call('pick')
  if (generation !== opened || !picker.open || !online || (active && !adding)) return
  choices = list ?? []
  filterChoices()
}
$('share').onclick = () => {
  const chosen = choices.find((s) => s.id === field('windows').value)
  if (!chosen || (active && !adding) || !online) return
  void call('share', {
    ...chosen,
    audio: field('audio').value,
    input: field('input').checked,
    resize: field('resize').checked,
  })
  picker.close()
}
async function offerImage(file: File) {
  const current = generation
  const bytes = await embeddedPng(file)
  if (!online || generation !== current) return
  if (!bytes) {
    label('warning', 'Use a PNG under 3.9 MB or save the image and drag the file.')
    hide('warning', false)
    return
  }
  await call('png', bytes)
}
window.onpaste = (e) => {
  const files = e.clipboardData?.files
  if (!online || !modal('filePicker').open || files?.length !== 1 || files[0].type !== 'image/png')
    return
  e.preventDefault()
  modal('filePicker').close()
  void offerImage(files[0])
}
function canDrop(e: DragEvent) {
  return (
    online &&
    !document.querySelector('dialog[open]:not(#filePicker)') &&
    e.dataTransfer?.types.includes('Files')
  )
}
window.ondragover = (e) => {
  e.preventDefault()
  const accept = !!canDrop(e)
  if (e.dataTransfer) e.dataTransfer.dropEffect = accept ? 'copy' : 'none'
  document.body.classList.toggle('offering', accept)
}
window.ondragleave = (e) => {
  if (!e.relatedTarget) document.body.classList.remove('offering')
}
window.ondrop = (e) => {
  document.body.classList.remove('offering')
  e.preventDefault()
  if (
    online &&
    !document.querySelector('dialog[open]:not(#filePicker)') &&
    e.dataTransfer?.files.length
  ) {
    modal('filePicker').close()
    const files = [...e.dataTransfer.files]
    if (files.length === 1 && !window.span.pathsAvailable(files[0])) void offerImage(files[0])
    else drop(files)
  }
}
send('ready')
