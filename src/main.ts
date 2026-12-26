import { audioMode, appAudio, type AudioMode } from './audio.ts'
import { fileTarget } from './drop.ts'
import { lanTest } from './lan-test.ts'
import { viewerBounds, type Drop } from './drag.ts'
import { alignments } from './layout.ts'
import { canForwardInput, directSDP, sides, resizeCommand, usesMediaPort } from './input.ts'
import {
  app,
  shell,
  BrowserWindow,
  dialog,
  globalShortcut,
  systemPreferences,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  Tray,
} from 'electron'
import { profile } from './profile.ts'
import { isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  smoke,
  capturePolicy,
  permissions,
  panel,
  mediaPanel,
  sources,
  mac,
  resources,
} from './media.ts'
import { Link, identity, interfaces, PORT } from './link.ts'
import { Control, inputWarning } from './edge.ts'
import { webAddress } from './web-link.ts'
import { FileQueue } from './files.ts'
import { ClipboardSync } from './clipboard.ts'
import { systemClipboard, checkClipboard } from './system-clipboard.ts'

const testing = process.argv.includes('--span-test')
if (testing) {
  // A native error dialog on a headless runner would leave CI waiting for a click.
  process.on('uncaughtException', (error) => {
    console.error('Smoke test failed', error.name, error.message)
    app.exit(1)
  })
}
const path = join(app.getPath('userData'), 'device.dat')
async function workspace() {
  const temporary = process.argv.includes('--temporary')
  const device = temporary ? undefined : profile(path, safeStorage)
  const saved = (await device?.load()) ?? {
    credentials: await identity(),
    trusted: '',
    side: mac ? 'right' : 'left',
  }
  let pending: Promise<void> | undefined
  function save() {
    if (!device || !saved.trusted) return
    const task = device
      .save(JSON.stringify(saved))
      .catch(() => {
        if (pending === task)
          warning(
            'Could not save pairing or display settings. Check secure storage before quitting.',
          )
      })
      .finally(() => {
        if (pending === task) pending = undefined
      })
    pending = task
  }
  const link = new Link(saved.credentials)
  let pausedByLock = false
  link.trusted = saved.trusted
  link.onTrust = (id) => {
    saved.trusted = id
    save()
  }
  const control = new Control(link)
  control.side = saved.side
  if (alignments.includes(saved.alignment)) control.alignment = saved.alignment
  if (saved.display !== undefined) control.display = saved.display
  control.revision = saved.revision ?? 0
  control.layoutChanged = () => {
    saved.side = control.side
    saved.alignment = control.alignment
    saved.revision = control.revision
    save()
  }
  const desk = panel('desk', {
    width: 720,
    height: 728,
    minWidth: 540,
    minHeight: 440,
    backgroundColor: '#ffffff',
  })
  const wc = desk.webContents
  const show = () => {
    desk.show()
    desk.focus()
  }
  const files = new FileQueue((op, data) => link.send(op, data))
  const links = new Map<string, string>()
  let video: ReturnType<typeof mediaPanel> | undefined
  let audioPipe: ReturnType<typeof appAudio> | undefined
  let audioWindow = 0
  let soundEnabled = false
  let soundVersion = 0
  let soundReady = false
  let shareGeneration = 0
  let arrival: number | undefined
  let parkOnDisplay = false
  let moveAsideOnDrop = true
  let token = '',
    status = '',
    warn = '',
    metrics = {},
    wasOnline = false,
    quitting = false,
    controlWindow = false,
    resizeWindow = false,
    remoteInput = false,
    nextResize = 0
  let clips: ClipboardSync | undefined,
    localClip = false,
    remoteClip = false
  let deadline: NodeJS.Timeout | undefined
  let watch: NodeJS.Timeout | undefined
  const icon = nativeImage.createFromPath(join(__dirname, 'span.png')).resize({ width: 18 })
  const tray = new Tray(icon)
  tray.setToolTip('Span')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Span', click: show },
      { label: 'Release control', click: () => panic() },
      { label: 'Quit Span', click: () => app.quit() },
    ]),
  )
  tray.on('click', show)
  app.on('activate', show)
  app.on('second-instance', show)
  desk.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      desk.hide()
    }
  })
  const releaseKey = 'Control+Shift+F12'
  let shortcut = false
  function state() {
    if (wc.isDestroyed() || quitting) return
    wc.send('update', 'state', {
      online: link.online,
      links: [...links],
      temporary,
      enabled: link.enabled,
      helperFailed: control.failed,
      pausedByLock,
      peer: link.peer,
      peers: [...link.peers.values()].filter((p) => !link.trusted || p.id === link.trusted),
      code: link.code,
      accepted: link.accepted,
      trusted: !!link.trusted,
      local: interfaces().map((i) => i.ip),
      mac,
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id,
        label: d.label,
        width: d.bounds.width,
        height: d.bounds.height,
        scale: d.scaleFactor,
      })),
      display: control.monitor.id,
      peerDisplay: control.peerDisplay,
      alignment: control.alignment,
      side: control.side,
      control: control.allow,
      drag: control.shareDrag,
      fileDrag: control.fileDrag,
      directDrag: control.directDrag,
      clip: localClip,
      input: controlWindow,
      soundSession: audioWindow && soundReady ? token : '',
      soundEnabled,
      sourceHidden,
      resize: resizeWindow,
      parked: control.parked,
      screen: permissions(),
      access:
        mac && !link.online
          ? systemPreferences.isTrustedAccessibilityClient(false)
          : control.available,
      active: !!video,
      sending: !!video?.sender,
      status:
        status + (sourceHidden ? ' · Restore the original or switch back to its desktop.' : ''),
      warn:
        warn ||
        (control.returnPending
          ? 'Switch to the original desktop to finish returning the window.'
          : ''),
      shortcut,
      incoming: control.receiving,
      outgoing: !!control.portal,
      edgeReady: !!control.remote,
      remoteClip,
    })
  }
  function warning(s: string) {
    if (warn === s) return
    warn = s
    state()
  }
  link.onError = control.warn = warning
  let keyboardBlocked = false
  let sourceHidden = false
  let mediaInterrupted = false
  let viewerInterrupted = false
  let viewerPaused = false
  const blockedVideo = () => sourceHidden || mediaInterrupted || viewerInterrupted || viewerPaused
  function updateRecovery() {
    if (!video?.sender) return
    if (blockedVideo()) control.write('reset')
    announceControl()
  }
  control.keyboardBlocked = (blocked) => {
    if (!video?.sender || !controlWindow || keyboardBlocked === blocked) return
    keyboardBlocked = blocked
    link.send('keyboardBlocked', { token, value: blocked })
    if (!blocked && warn === inputWarning) warning('')
  }
  function announceControl() {
    if (!controlWindow || blockedVideo()) keyboardBlocked = false
    if (video?.sender)
      link.send('access', { token, value: controlWindow && control.available && !blockedVideo() })
  }
  control.changed = () => {
    if (!control.available && (controlWindow || resizeWindow)) {
      controlWindow = resizeWindow = false
      announceControl()
    }
    state()
  }
  let landing: ReturnType<typeof fileTarget> | undefined
  function disableEdgeFiles() {
    control.fileDrag = false
    const old = landing
    landing = undefined
    old?.w.destroy()
  }
  control.dropZone = (zone, released) => {
    if (!landing) return
    if (!control.fileDrag) return disableEdgeFiles()
    if (video || !link.online) landing.update()
    else landing.update(zone, released)
  }
  let fileFrame: NodeJS.Timeout | undefined
  files.update = () => {
    fileFrame ??= setTimeout(() => {
      fileFrame = undefined
      if (!quitting && !wc.isDestroyed()) wc.send('update', 'transfer', files.state())
    }, 16)
  }
  files.error = () =>
    warning(
      'Transfer failed. Check for changed files, unsupported names, disk space and the 512 MiB / 256 entry limits. Retry by dropping again.',
    )
  let clipboardPeer: typeof link.peer
  files.mark = (ticket) => control.write('markfiles ' + ticket)
  files.clipboard = (paths, ticket) => {
    if (!link.online) return
    const cmd = ticket === undefined ? 'copyfiles' : 'copyif ' + ticket
    control.write(cmd + ' ' + paths.map((p) => Buffer.from(p).toString('hex')).join(' '))
  }
  control.fileClipboard = (paths) => {
    if (!link.online || clipboardPeer !== link.peer) return
    clipboardPeer = undefined
    if (!paths)
      return warning('Could not read the full selection. Copy fewer files or use Choose files.')
    if (!paths.length) return warning('Copy files in Finder or File Explorer first.')
    files.offer(paths)
  }
  control.busy = () => !!video
  let viewerId = 0
  control.viewerId = () => viewerId
  let dragCue: ReturnType<typeof fileTarget> | undefined
  control.dragHint = (ready) => {
    if (viewerId) video?.wc.send('update', 'returnHint', ready)
    if (!dragCue) return
    if (!ready || video || !control.shareDrag) return dragCue.update()
    const { x, y, width, height } = control.bounds
    const side = control.side
    dragCue.update({
      x: x + (side === 'left' ? 32 : side === 'right' ? width - 200 : (width - 168) / 2),
      y: y + (side === 'top' ? 32 : side === 'bottom' ? height - 116 : (height - 84) / 2),
      width: 168,
      height: 84,
    })
  }
  function closeCue() {
    dragCue?.w.destroy()
    dragCue = undefined
  }
  function setAppSound(enabled: boolean) {
    if (!video?.sender || !audioWindow || !soundReady) return
    if (enabled && sourceHidden) {
      soundEnabled = false
      status = 'Sharing one window'
      warning('Restore the original before sharing app sound.')
      return
    }
    soundEnabled = enabled
    audioPipe?.close()
    audioPipe = undefined
    status = enabled ? 'Sharing one window with app audio' : 'Sharing one window'
    video.wc.send('update', 'appSound', { version: ++soundVersion, enabled })
    link.send('soundActive', { token, value: enabled })
    state()
  }
  function finish(notify = true) {
    const old = video
    if (!old) return
    audioWindow = 0
    soundReady = soundEnabled = false
    audioPipe?.close()
    audioPipe = undefined
    video = undefined
    viewerId = 0
    arrival = undefined
    parkOnDisplay = false
    control.drag.cancel()
    clearTimeout(deadline)
    clearInterval(watch)
    if (notify) link.send('stop', { token })
    token = status = ''
    if (warn === inputWarning) warn = ''
    keyboardBlocked = false
    sourceHidden = false
    mediaInterrupted = viewerInterrupted = viewerPaused = false
    control.sourceStatus = () => {}
    metrics = {}
    control.write('reset')
    if (old.sender) control.write(mac ? 'return' : 'unpark')
    if (!old.w.isDestroyed()) old.w.destroy()
    controlWindow = resizeWindow = remoteInput = false
    state()
  }
  function panic() {
    disableEdgeFiles()
    closeCue()
    shareGeneration++
    control.allow = control.shareDrag = control.directDrag = controlWindow = resizeWindow = false
    control.release()
    control.write('reset')
    control.advertise()
    finish()
    state()
  }
  function reset() {
    clipboardPeer = undefined
    control.pointerTiming = undefined
    control.recenterTiming = undefined
    control.peerDisplay = undefined
    control.remote = undefined
    localClip = remoteClip = false
    if (clips) clips.active = false
    clips = undefined
    links.clear()
    files.reset()
    panic()
  }
  link.onState = () => {
    if (wasOnline !== link.online) {
      wasOnline = link.online
      if (!wasOnline) {
        reset()
        control.disconnect()
        if (shortcut) globalShortcut.unregister(releaseKey)
        shortcut = false
      } else {
        warn = ''
        shortcut = globalShortcut.register(releaseKey, panic)
        control.start()
        control.advertise()
      }
    }
    state()
  }
  function clipboardSession() {
    if (clips) clips.active = false
    clips = undefined
    if (!localClip || !remoteClip) return
    clips = systemClipboard((data) => link.send('clip', data))
    void sync()
  }
  async function sync(data?: unknown) {
    const active = clips
    try {
      await active?.run(data)
    } catch {
      if (active !== clips) return
      localClip = false
      clipboardSession()
      link.send('sync', false)
      warning('Clipboard unavailable. Sync paused.')
    }
  }
  setInterval(() => void sync(), 650)
  function openVideo(
    id: string,
    source?: Electron.DesktopCapturerSource,
    audio: AudioMode = 'local',
    along?: number,
  ) {
    shareGeneration++
    control.release()
    token = id
    const position =
      !source && typeof along === 'number' && along >= 0 && along <= 1
        ? viewerBounds(control.monitor.workArea, control.side, along)
        : undefined
    const current = (video = mediaPanel(source, audio === 'system', false, position))
    if (source) {
      const id = Number(source.id.split(':')[1])
      control.target(id)
      if (audio !== 'system') audioWindow = id
      soundEnabled = audio === 'application'
    }
    const sharing =
      'Sharing one window' +
      (audio === 'system'
        ? ' and all system audio'
        : audio === 'application'
          ? ' with app audio'
          : '')
    status = source ? sharing : 'Receiving one window'
    warn = ''
    const end = () => {
      if (video === current) finish()
    }
    if (source) {
      let checking = false
      let missing = false
      const placement = setInterval(() => {
        if (video === current && control.parked && control.available) control.write('maintain')
      }, 400)
      current.w.once('closed', () => clearInterval(placement))
      if (mac) {
        const generation = shareGeneration
        let lastReply = Date.now()
        control.sourceStatus = (reply, visibility) => {
          if (current !== video || generation !== reply) return
          lastReply = Date.now()
          if (visibility !== 'visible' && visibility !== 'hidden') {
            end()
            return warning(
              'Sharing stopped because the original closed or could no longer be identified.',
            )
          }
          const hidden = visibility === 'hidden'
          if (sourceHidden === hidden) return
          sourceHidden = hidden
          if (hidden) control.write('reset')
          announceControl()
          link.send('sourceHidden', { token, value: hidden })
          state()
        }
        watch = setInterval(() => {
          if (Date.now() - lastReply > 5000) {
            end()
            return warning('Window checks stalled. Restart Span before sharing again.')
          }
          control.write('source ' + generation)
        }, 800)
      } else
        watch = setInterval(async () => {
          if (checking) return
          checking = true
          try {
            if ((await sources()).some((s) => s.id === source.id)) missing = false
            else if (control.parked && !missing) missing = true
            else end()
          } catch {
            end()
          } finally {
            checking = false
          }
        }, 2500)
    }
    current.w.on('closed', end)
    current.wc.on('render-process-gone', end)
    if (!source) {
      const pause = (value: boolean) => {
        if (current !== video) return
        if (value) mediaInterrupted = true
        current.wc.send('update', 'viewerPaused', value)
        link.send('pause', { token, value })
      }
      current.w.on('minimize', () => pause(true))
      current.w.on('restore', () => pause(false))
      viewerId = Number(current.w.getMediaSourceId().split(':')[1])
      const requestSize = () => {
        if (current === video && !current.w.isMinimized()) current.wc.send('update', 'measureVideo')
      }
      current.w.on('resized', requestSize)
      current.w.on('maximize', requestSize)
      current.w.on('unmaximize', requestSize)
    }
    deadline = setTimeout(() => {
      end()
      warning(
        'Stream timed out. Close other Span tests, check UDP 47622 and 47623 and restore the original window.',
      )
    }, 20000)
    state()
    return current
  }
  function excluded(id: string) {
    return BrowserWindow.getAllWindows().some(
      (w) =>
        w.getMediaSourceId().split(':')[1] === id.split(':')[1] &&
        w.getTitle() !== 'Span test pattern',
    )
  }
  async function share(
    request: {
      id: string
      name: string
      audio?: AudioMode
      input?: boolean
      resize?: boolean
    },
    drop?: Drop,
  ) {
    const peer = link.peer
    if (!link.online || video || !peer) return
    const generation = ++shareGeneration
    try {
      const source = (await sources()).find((s) => s.id === request.id && !excluded(s.id))
      if (shareGeneration !== generation || !link.online || link.peer !== peer || video) return
      if (!source || !/^window:[1-9]\d*:\d+$/.test(source.id))
        return warning(
          mac
            ? 'Window unavailable. Move it to the same desktop as Span, then select it again.'
            : 'Window unavailable. Restore it and select it again.',
        )
      if (source.name !== request.name)
        return warning('The window title changed. Choose the window again before sharing.')
      if (drop && !control.shareDrag) return
      if (drop && control.directDrag && (!control.available || !shortcut || !permissions())) {
        control.shareDrag = control.directDrag = false
        return warning('Window dragging stopped. Check permissions and the emergency shortcut.')
      }
      openVideo(randomUUID(), source, audioMode(request.audio))
      if (drop) {
        arrival = drop.along
        parkOnDisplay = mac && moveAsideOnDrop && control.available && shortcut
        const size = drop.snapped ? [drop.snapped.width, drop.snapped.height] : []
        control.write(
          ['restore', Math.round(drop.origin.x), Math.round(drop.origin.y), ...size].join(' '),
        )
      }
      controlWindow = request.input === true && control.available && shortcut
      resizeWindow = request.resize === true && control.available && shortcut
      state()
    } catch {
      warning('Unable to capture. Check Screen Recording and restart Span.')
    }
  }
  let prompting = false
  control.offer = async (drop) => {
    const { id } = drop
    if (prompting) return
    prompting = true
    const generation = shareGeneration
    try {
      if (video) {
        if (control.viewerId() === id) finish()
        return
      }
      if (!control.shareDrag) return
      const source = (await sources()).find(
        (s) => Number(s.id.split(':')[1]) === id && !excluded(s.id),
      )
      if (video || !link.online || !control.shareDrag || generation !== shareGeneration) return
      if (!source)
        return warning('Window unavailable. Check Screen Recording or choose a window manually.')
      const peer = link.peer
      if (control.directDrag && control.available && shortcut)
        return await share({ id: source.id, name: source.name, input: true }, drop)
      const result = await dialog.showMessageBox({
        message: 'Share ' + source.name + ' with the paired device?',
        detail: 'App sound includes all tabs and windows of this app. Sound still plays here.',
        buttons: ['Cancel', 'Share window', 'Share with app sound'],
        ...(control.available && shortcut
          ? { checkboxLabel: 'Allow keyboard and mouse control', checkboxChecked: false }
          : {}),
        cancelId: 0,
        defaultId: 0,
      })
      if (
        (result.response === 1 || result.response === 2) &&
        control.shareDrag &&
        link.peer === peer &&
        generation === shareGeneration
      )
        await share(
          {
            id: source.id,
            name: source.name,
            input: result.checkboxChecked,
            audio: result.response === 2 ? 'application' : 'local',
          },
          drop,
        )
    } catch {
      warning('Unable to identify this window. Try Share a window.')
    } finally {
      prompting = false
    }
  }
  link.onData = ({ op, data }) => {
    if (op === 'webLink') {
      const url = webAddress(data)
      if (!url || links.size >= 8) {
        link.send('linkRefused')
        return
      }
      if (![...links.values()].includes(url)) {
        links.set(randomUUID(), url)
        state()
        if (!desk.isFocused()) desk.showInactive()
      }
      return
    }
    if (op === 'linkRefused')
      return warning('Link declined. Clear received links on the other computer and try again.')
    if (op === 'file') {
      if (files.receive(data) && !desk.isFocused()) desk.showInactive()
      return
    }
    if (op === 'sync' && typeof data === 'boolean') {
      remoteClip = data
      clipboardSession()
      state()
      return
    }
    if (op === 'clip') return void sync(data)
    if (['layout', 'display', 'desktop', 'leave', 'enter'].includes(op))
      return control.receive(op, data)
    if (!data || typeof data.token !== 'string' || !/^[0-9a-f-]{36}$/.test(data.token)) return
    const d = data.value
    if (op === 'signal' && d && typeof d.sdp === 'string' && d.sdp.length < 100000) {
      if (d.type !== 'offer' && d.type !== 'answer') return
      d.sdp = directSDP(d.sdp, link.peer!.ip)
      if (!usesMediaPort(d.sdp, PORT + (d.type === 'offer' ? 1 : 2))) {
        link.send('stop', { token: data.token })
        if (video && data.token === token) finish(false)
        return warning('Unexpected media port. Update both devices and check UDP 47622 and 47623.')
      }
      if (d.type === 'offer') {
        if (video || control.receiving || control.portal)
          return link.send('stop', { token: data.token })
        openVideo(data.token, undefined, 'local', data.along).signal(d)
      } else if (d.type === 'answer' && video?.sender && data.token === token) {
        video.signal(d)
        announceControl()
      }
      return
    }
    if (!video || data.token !== token) return
    if (op === 'presented' && video.sender && audioWindow && !soundReady) {
      soundReady = true
      if (soundEnabled) setAppSound(true)
      else state()
    }
    if (op === 'soundActive' && !video.sender && typeof d === 'boolean')
      video.wc.send('update', 'soundActive', d)
    if (op === 'presented' && video.sender && parkOnDisplay) {
      parkOnDisplay = false
      if (control.available && !resizeWindow) control.write('park')
    }
    if (op === 'access' && !video.sender && typeof d === 'boolean') {
      remoteInput = d
      video.wc.send('update', 'access', d)
    }
    if (op === 'keyboardBlocked' && !video.sender && remoteInput && typeof d === 'boolean')
      video.wc.send('update', 'keyboardBlocked', d)
    if (op === 'sourceHidden' && !video.sender && typeof d === 'boolean')
      video.wc.send('update', 'sourceHidden', d)
    if (op === 'stop') finish(false)
    if (op === 'interrupted' && typeof d === 'boolean') {
      if (video.sender) {
        viewerInterrupted = d
        updateRecovery()
      } else video.wc.send('update', 'senderInterrupted', d)
    }
    if (op === 'input' && video?.sender && !blockedVideo() && controlWindow && control.available)
      control.input(d)
    if (
      op === 'resize' &&
      video?.sender &&
      !blockedVideo() &&
      resizeWindow &&
      control.available &&
      Date.now() >= nextResize
    ) {
      const cmd = resizeCommand(d)
      if (cmd) {
        nextResize = Date.now() + 200
        control.write(cmd)
      }
    }
    if (op === 'pause' && video?.sender && typeof d === 'boolean' && viewerPaused !== d) {
      viewerPaused = d
      updateRecovery()
      video.wc.send('update', 'pause', d)
    }
  }
  ipcMain.on('send', ({ sender }, op, data) => {
    if (sender === control.portal?.webContents && op === 'portal') return control.forward(data)
    if (sender === wc) {
      if (op === 'quit') return app.quit()
      if (op === 'ready') state()
      if (op === 'out' && desk.isFocused() && link.online) {
        const paths = files.paths(data)
        if (!paths) return
        try {
          wc.startDrag({ file: paths[0], files: paths, icon })
        } catch {
          warning('Drag could not start. Try Drag out again or use Copy files.')
        }
      }
      return
    }
    if (!video || sender !== video.wc) return
    if (op === 'interrupted' && typeof data === 'boolean') {
      mediaInterrupted = data
      updateRecovery()
      link.send('interrupted', { token, value: data })
      return
    }
    if (
      op === 'appAudio' &&
      video.sender &&
      audioWindow &&
      soundEnabled &&
      soundReady &&
      data === soundVersion &&
      !audioPipe
    ) {
      if (sourceHidden) {
        setAppSound(false)
        return warning('Restore the original before sharing app sound.')
      }
      audioPipe = appAudio(video.wc, audioWindow, soundVersion)
      return
    }
    if (op === 'audioAck' && data === soundVersion) return audioPipe?.ack()
    if (op === 'ready') {
      video.start()
      if (!video.sender) {
        mediaInterrupted = video.w.isMinimized()
        if (mediaInterrupted) video.wc.send('update', 'viewerPaused', true)
      }
    }
    if (op === 'stop') {
      finish()
      if (data) warning(data)
      return
    }
    if (
      op === 'signal' ||
      (op === 'presented' && !video.sender) ||
      (op === 'resize' && !video.sender) ||
      (op === 'input' &&
        !mediaInterrupted &&
        canForwardInput(video.sender, remoteInput, video.w.isFocused(), data))
    )
      link.send(op, { token, value: data, along: op === 'signal' ? arrival : undefined })
    if (op === 'audioUnavailable' && video.sender) {
      if (audioWindow) {
        if (!soundEnabled || data !== soundVersion) return
        setAppSound(false)
      } else status = 'Sharing one window'
      warning('Audio unavailable. Sharing video only.')
    }
    if (op === 'metrics') {
      if (data.frames > 0) clearTimeout(deadline)
      metrics = data
    }
  })
  ipcMain.on('drop', ({ sender }, paths, png) => {
    if (!link.online) return
    if (sender !== wc) {
      if (!landing?.accepts(sender) || !control.fileDrag || video) return
      control.dropZone()
      desk.showInactive()
      if (png instanceof Uint8Array) return files.offerPng(png)
    }
    if (
      !Array.isArray(paths) ||
      !paths.length ||
      paths.length > 256 ||
      !paths.every((p) => typeof p === 'string' && isAbsolute(p))
    )
      return warning(
        'Drop up to 256 files or folders, or one embedded PNG up to 3.9 MB. Save other web images first.',
      )
    files.offer(paths)
  })
  ipcMain.handle('call', async ({ sender }, op, data) => {
    if (sender !== wc) return
    warn = ''
    if (op === 'connect') {
      const peer = link.peers.get(data)
      if (peer) link.pair(peer)
    }
    if (op === 'confirm') link.confirm(data)
    if (op === 'reject') link.disconnect()
    if (op === 'forget') {
      try {
        device?.forget()
        pending = undefined
      } catch {
        link.enabled = false
        link.disconnect()
        return warning(
          'Could not forget this computer. Check file permissions and retry before restarting.',
        )
      }
      link.trusted = ''
      link.onTrust('')
      link.disconnect()
    }
    if (op === 'network' && !control.failed) {
      pausedByLock = false
      link.enabled = !link.enabled
      link.peers.clear()
      link.disconnect()
    }
    if (op === 'fixture') panel('fixture', { width: 800, height: 540 })
    if (link.online) {
      if (op === 'sendLink') {
        const url = webAddress(data)
        return !!url && link.send('webLink', url)
      }
      if (op === 'dismissLink') links.delete(data)
      if (op === 'openLink' && desk.isFocused() && !control.receiving) {
        const url = webAddress(links.get(data))
        if (url) {
          try {
            await shell.openExternal(url)
            links.delete(data)
          } catch {
            return warning('Could not open the link. Check your default browser.')
          }
        }
      }
      if (op === 'pick') {
        try {
          return (await sources())
            .filter((s) => !excluded(s.id))
            .map((s) => ({ name: s.name, id: s.id }))
        } catch {
          warning('Allow Screen Recording in System Settings and restart Span.')
          return []
        }
      }
      if (op === 'share') await share(data)
      if (
        op === 'appSound' &&
        data?.session === token &&
        typeof data.enabled === 'boolean' &&
        soundEnabled !== data.enabled
      )
        setAppSound(data.enabled)
      if (op === 'showViewer' && video && !video.sender) {
        if (video.w.isMinimized()) video.w.restore()
        video.w.show()
        video.w.focus()
      }
      if (op === 'png') files.offerPng(data)
      if (op === 'fileDrag') {
        disableEdgeFiles()
        if (data === true) {
          const target = (landing = fileTarget(!!link.peer?.mac))
          control.fileDrag = true
          target.w.once('closed', () => {
            if (target !== landing) return
            landing = undefined
            control.fileDrag = false
            state()
          })
        }
      }
      if (op === 'browse') {
        const peer = link.peer
        const selection = await dialog
          .showOpenDialog(desk, {
            properties: ['openFile', 'multiSelections'],
          })
          .catch(() => undefined)
        if (!selection)
          return warning('Could not open the file picker. Drop files into Span instead.')
        if (selection.canceled || !selection.filePaths.length || !link.online || link.peer !== peer)
          return
        files.offer(selection.filePaths)
      }
      if (op === 'stop') finish()
      if (op === 'clip') {
        localClip = !!data
        link.send('sync', localClip)
        clipboardSession()
      }
      if (op === 'offerFiles') {
        clipboardPeer = link.peer
        control.write('readfiles')
      }
      if (op === 'copyFiles' && files.paths(data)) files.accept(data, true)
      if (op === 'receiveCopy') files.accept(data, true)
      if (op === 'accept') files.accept(data)
      if (op === 'cancel') files.cancel(data)
      if (op === 'fileMenu' && Array.isArray(data) && data.length && data.length <= 256) {
        const ready = !!files.paths(data)
        const count = data.length === 1 ? '' : ' ' + data.length + ' items'
        Menu.buildFromTemplate([
          {
            label: (ready ? 'Copy' : 'Receive and copy') + count,
            click: () => files.accept(data, true),
          },
          { label: (ready ? 'Clear' : 'Remove') + count, click: () => files.cancel(data) },
        ]).popup({ window: desk })
      }
      if (op === 'input' && video?.sender) {
        controlWindow = !!data && control.available && shortcut
        if (!controlWindow) control.write('reset')
        announceControl()
      }
      if (op === 'park' && video?.sender && control.available && shortcut) {
        parkOnDisplay = false
        if (data === false) control.write('unpark')
        if (data === true && !control.parked && !resizeWindow) control.write('park')
      }
      if (op === 'resize' && video?.sender && !control.parked)
        resizeWindow = data === true && control.available && shortcut
      if (op === 'control') {
        control.allow = !!data && control.available && shortcut
        control.release()
        control.advertise()
      }
      if (op === 'drag') {
        const attempt = ++shareGeneration
        closeCue()
        control.drag.cancel()
        control.drag.lastResult = ''
        control.directDrag = control.shareDrag = false
        if (data === true) {
          const peer = link.peer
          const canControl = control.available && shortcut && permissions()
          const choice = await dialog
            .showMessageBox(desk, {
              message: 'What should happen when you drop a window at the paired edge?',
              detail:
                (mac && canControl
                  ? 'Some video players pause when hidden. Uncheck the box to keep the original visible. '
                  : '') +
                (canControl
                  ? 'Release within 24 pixels of the edge. Direct sharing lets the paired device see and control each window dropped there until disconnect. System audio stays off.'
                  : 'Span will ask before sharing each window. Direct control requires capture and input permissions and the release shortcut.'),
              buttons: canControl
                ? ['Cancel', 'Ask each time', 'Share and allow control']
                : ['Cancel', 'Ask each time'],
              ...(mac && canControl
                ? {
                    checkboxLabel: 'Move the original aside after dropping',
                    checkboxChecked: moveAsideOnDrop,
                  }
                : {}),
              defaultId: 1,
              cancelId: 0,
            })
            .catch(() => ({ response: 0 }))
          if (attempt !== shareGeneration || !link.online || link.peer !== peer) return state()
          control.directDrag = canControl && choice.response === 2 && control.available
          control.shareDrag = choice.response === 1 || control.directDrag
          if (mac && canControl && control.shareDrag && 'checkboxChecked' in choice)
            moveAsideOnDrop = choice.checkboxChecked === true
          if (control.shareDrag && !mac) dragCue = fileTarget(!!link.peer?.mac, true)
        }
      }
      if (
        (op === 'side' && sides.includes(data)) ||
        (op === 'alignment' && alignments.includes(data))
      ) {
        control.release()
        if (op === 'side') control.side = data
        else control.alignment = data
        control.revision++
        control.layoutChanged()
        control.advertise()
      }
      if (op === 'display' && screen.getAllDisplays().some((d) => d.id === data)) {
        control.release()
        saved.display = control.display = data
        save()
        control.advertise()
      }
    }
    state()
  })
  setInterval(() => {
    if (wc.isDestroyed()) return
    wc.send('update', 'metrics', {
      ...metrics,
      ...resources(),
      pointer: control.pointerTiming,
      recenter: control.recenterTiming,
      windowDrop: !mac && control.shareDrag ? control.drag.lastResult : '',
    })
  }, 1500)
  const changed = (restore = true) => {
    if (restore) {
      parkOnDisplay = false
      if (video?.sender) control.write('unpark')
    }
    control.release()
    control.advertise()
    state()
  }
  screen.on('display-added', () => changed())
  screen.on('display-removed', () => changed())
  screen.on('display-metrics-changed', (_, _display, metrics) =>
    changed(metrics.some((metric) => metric !== 'workArea')),
  )
  powerMonitor.on('suspend', () => link.disconnect())
  powerMonitor.on('lock-screen', () => {
    if (link.enabled) pausedByLock = true
    link.enabled = false
    link.disconnect()
  })
  app.on('before-quit', (event) => {
    if (pending) {
      event.preventDefault()
      if (!quitting) void pending.then(() => app.quit())
    }
    if (quitting) return
    quitting = true
    link.close()
    files.reset()
    control.stop()
    globalShortcut.unregisterAll()
    tray.destroy()
  })
  wc.on('render-process-gone', () => app.quit())
  await link.start()
  state()
}
if (!testing && !app.requestSingleInstanceLock()) app.quit()
else
  app
    .whenReady()
    .then(async () => {
      capturePolicy()
      if (testing && process.argv.includes('--lan-test')) return lanTest()
      if (
        testing &&
        process.env.GITHUB_ACTIONS === 'true' &&
        process.argv.includes('--clipboard-test')
      ) {
        await checkClipboard()
        app.exit(0)
        return
      }
      if (testing) return smoke(process.argv.includes('--native-test'))
      await workspace()
    })
    .catch((e) => {
      console.error('Startup error', e.name, e.code)
      if (!testing)
        dialog.showErrorBox(
          'Span cannot start',
          'Check secure storage, network access and TCP port 47621. For a new unsaved session, start with --temporary. ' +
            (e.code ?? e.name),
        )
      app.exit(1)
    })
