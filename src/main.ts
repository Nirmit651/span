import {
  windowSession,
  routeWindow,
  availableSession,
  balanceVideo,
  revokeSharing,
} from './window-session.ts'
import { MAX_WINDOWS, LoadGuard } from './capacity.ts'
import type { AudioMode } from './audio.ts'
import type { Drop } from './drag.ts'
import { sides } from './input.ts'
import { fileTarget } from './drop.ts'
import { lanTest } from './lan-test.ts'
import { alignments } from './layout.ts'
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
import { claimInstance, watchSelection, setShortcut } from './shortcut.ts'
import { profile } from './profile.ts'
import { isAbsolute, join } from 'node:path'
import { nativePath } from './native-path.ts'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { smoke, capturePolicy, permissions, panel, sources, mac, resources } from './media.ts'
import { Link, identity, interfaces } from './link.ts'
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
  const saved = (await device?.load(async () => {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: 'Span could not open your saved pairing',
      detail: mac
        ? 'Unlock your login Keychain and approve the Span prompt on this Mac. Your pairing has been kept. You can retry without pairing again.'
        : 'Make sure you are signed in to the Windows account that paired these computers. Your saved pairing has been kept.',
      buttons: ['Retry', 'Quit'],
      cancelId: 1,
    })
    if (response !== 0) app.exit(1)
    return response === 0
  })) ?? {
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
  let selection: string[] = []
  let selectionId = 0
  let explorer = false
  let explorerError = ''
  function configureExplorer(enabled?: boolean) {
    try {
      explorer = setShortcut(enabled)
      explorerError = ''
    } catch (error) {
      explorerError =
        error instanceof Error && error.message === 'conflict'
          ? 'Another shortcut uses this name. Rename it in shell:sendto, then retry.'
          : 'Could not update Send with Span. Check access to shell:sendto and try again.'
    }
  }
  configureExplorer()
  let shareGeneration = 0,
    captureGeneration = 0
  let warn = '',
    wasOnline = false,
    quitting = false,
    selected = 0
  let clipStatus = ''
  let clips: ClipboardSync | undefined,
    localClip = false,
    remoteClip = false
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
  app.on('second-instance', (_, argv) => {
    if (mac || !argv.includes('--send-with-span')) show()
  })
  desk.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      desk.hide()
    }
  })
  const releaseKey = 'Control+Shift+F12'
  let shortcut = false

  let load = new LoadGuard()
  let speed = 100
  powerMonitor.on('speed-limit-change', ({ limit }) => {
    speed = limit
  })
  let peerBusy = false
  // Monitor IDs can be recycled after a display or connection change.
  let playbackMonitor: number | undefined
  let displayStatus = ''
  control.displayStatus = (status) => {
    if (mac || !link.online) return
    displayStatus = status
    state()
  }
  function extraDisplays(): Electron.Display[] {
    const primary = screen.getPrimaryDisplay().id
    return screen
      .getAllDisplays()
      .filter(
        (d) =>
          physical(d) &&
          d.id !== primary &&
          d.id !== control.monitor.id &&
          d.id !== -1 &&
          (!mac || d.id > 0),
      )
  }
  const busy = () => load.busy || peerBusy
  const host = {
    desktop: control,
    load: () => load,
    state,
    warning,
    shortcut: () => shortcut,
    canUsePlayback: (): boolean => playbackOnDrop(),
    parkingPoint() {
      if (playbackMonitor === undefined) return
      const d = extraDisplays().find((d) => d.id === playbackMonitor)
      if (!d) return
      if (mac) return { display: d.id }
      const { x, y, width, height } = d.bounds
      return screen.dipToScreenPoint({
        x: x + Math.floor(width / 2),
        y: y + Math.floor(height / 2),
      })
    },
    async requestSound(
      title: string,
      signal: AbortSignal,
    ): Promise<'application' | 'move' | 'local'> {
      show()
      const other = link.peer?.mac ? 'Mac' : 'Windows PC'
      const result = await dialog.showMessageBox(desk, {
        message: 'Where should this app play?',
        detail:
          title +
          '\n\nIncludes all windows of this app. Other apps keep their sound here. ' +
          (mac
            ? 'Moving audio requires macOS 14.2 or later and system audio permission.'
            : 'Start playback first. Span uses VB-CABLE for this app. Return sound before closing it. If it stays silent, select Default for this app in Windows Volume mixer.'),
        buttons: ['Keep here', 'Play on ' + other + ' only', 'Play on both'],
        defaultId: 0,
        cancelId: 0,
        signal,
      })
      return result.response === 1 ? 'move' : result.response === 2 ? 'application' : 'local'
    },
    clearInputWarning() {
      if (warn === inputWarning) warn = ''
    },
    begin(slot: number) {
      selected = slot
      warn = ''
      return ++captureGeneration
    },
    end() {
      shareGeneration++
      state()
    },
  }
  const sessions = Array.from({ length: MAX_WINDOWS }, (_, slot) => {
    // Desktop crossing retargets its helper. Keep each window's HWND/AX target intact.
    const input = new Control(link, control, slot)
    input.warn = warning
    return windowSession(slot, input, host)
  })
  const helperFailed = () => control.failed || sessions.some((s) => s.control.failed)
  const playbackBuild = existsSync(nativePath(mac ? 'playback-display' : 'input.exe'))
  const playbackOnDrop = () => playbackBuild && (saved.playbackOnDrop ?? mac) === true
  const playback = control.playback
  const physical = (d: Electron.Display) => playback.physical(d)
  const active = () => sessions.filter((s) => s.video)
  const current = () =>
    sessions[selected]?.video ? sessions[selected] : (active()[0] ?? sessions[0])
  const admissionLimit = () => (busy() ? 2 : link.windowLimit)
  const canShare = () =>
    !control.receiving && !control.portal && !!availableSession(sessions, admissionLimit())
  let crossing = false
  control.changed = () => {
    const next = control.receiving || !!control.portal
    if (next !== crossing) {
      crossing = next
      for (const s of sessions) s.desktopChanged()
    }
    state()
  }
  function state() {
    if (wc.isDestroyed() || quitting) return
    balanceVideo(sessions, busy())
    wc.send('update', 'state', {
      online: link.online,
      links: [...links],
      temporary,
      build: link.build,
      explorer: !mac && app.isPackaged ? explorer : undefined,
      explorerError,
      selection,
      selectionId,
      enabled: link.enabled,
      helperFailed: helperFailed(),
      pausedByLock: link.pausedByLock,
      peer: link.peer,
      peers: [...link.peers.values()].filter((p) => !link.trusted || p.id === link.trusted),
      code: link.code,
      accepted: link.accepted,
      trusted: !!link.trusted,
      local: interfaces().map((i) => i.ip),
      mac,
      playbackBuild,
      standby: playback.standby,
      displayStatus,
      playbackOnDrop: playbackOnDrop(),
      moveAsideOnDrop: playbackMonitor !== undefined || saved.moveAsideOnDrop !== false,
      playbackMonitor,
      extraDisplays: extraDisplays().map(({ id, label, bounds }) => ({
        id,
        label,
        width: bounds.width,
        height: bounds.height,
      })),
      playback: current().control.playback.phase,
      displays: screen
        .getAllDisplays()
        .filter(physical)
        .map((d) => ({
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
      fileDrag: link.online ? control.fileDrag : saved.fileDrag !== false,
      saveDrops: files.savingDrops,
      directDrag: control.directDrag,
      clip: localClip,

      ...current().snapshot(),
      windows: active().map((s) => ({ ...s.snapshot(), label: s.label })),
      canShare: canShare(),
      windowLimit: link.windowLimit,
      busy: busy(),
      screen: permissions(),
      access:
        mac && !link.online
          ? systemPreferences.isTrustedAccessibilityClient(false)
          : control.available,
      warn:
        warn ||
        (sessions.some((s) => s.control.returnPending)
          ? 'Switch to the original desktop to finish returning the window.'
          : ''),
      shortcut,
      incoming: control.receiving,
      outgoing: !!control.portal,
      edgeReady: !!control.remote,
      remoteClip,
      clipStatus,
    })
  }
  function warning(s: string) {
    if (warn === s) return
    warn = s
    state()
  }
  link.onError = control.warn = warning
  let discardShortcut: (() => void) | undefined
  try {
    discardShortcut = watchSelection((paths) => {
      if (link.online && !control.receiving && (mac || explorer) && !selection.length) {
        files.offer(paths)
        return
      }
      if (desk.isMinimized()) desk.restore()
      show()
      if (selection.length + paths.length > 256)
        return warning('Review the current selection before adding more files.')
      if (control.receiving)
        return warning('Return control to this computer before using Send with Span.')
      selection = [...selection, ...paths]
      selectionId++
      state()
    })
  } catch {
    warning('Send with Span is unavailable. Drop files into this window instead.')
  }
  let landing: ReturnType<typeof fileTarget> | undefined
  function disableEdgeFiles() {
    control.fileDrag = false
    const old = landing
    landing = undefined
    old?.w.destroy()
  }
  function applyFileDrag(retry = true) {
    disableEdgeFiles()
    if (!link.online || saved.fileDrag === false || helperFailed()) return
    const target = (landing = fileTarget(!!link.peer?.mac))
    control.fileDrag = true
    target.w.once('closed', () => {
      if (target !== landing) return
      landing = undefined
      control.fileDrag = false
      if (!quitting && retry) applyFileDrag(false)
      else if (!quitting)
        warning('File dragging stopped. Turn it back on in Settings → Files to retry.')
      state()
    })
  }
  control.dropZone = (zone, released) => {
    if (!landing) return
    if (!control.fileDrag) return disableEdgeFiles()
    if (!link.online) landing.update()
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
  files.saveFailed = () =>
    warning(
      'Could not save to Downloads. Automatic saving stopped. Drag the ready item out of Span to keep it.',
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

  control.busy = () => !link.peer?.duplex && sessions.some((s) => s.video)
  control.viewerId = (id?: number) =>
    sessions.find((s) => s.viewerId && (id === undefined || s.viewerId === id))?.viewerId ?? 0
  control.canOfferWindow = () => control.shareDrag && canShare()
  let dragCue: ReturnType<typeof fileTarget> | undefined
  control.dragHint = (ready, id) => {
    for (const s of sessions)
      if (s.viewerId) s.video?.wc.send('update', 'returnHint', ready && s.viewerId === id)
    if (!dragCue) return
    if (!ready || !control.canOfferWindow() || control.viewerId(id)) return dragCue.update()
    const { x, y, width, height } = control.bounds
    const side = control.side
    dragCue.update({
      x: Math.round(
        x + (side === 'left' ? 32 : side === 'right' ? width - 200 : (width - 168) / 2),
      ),
      y: Math.round(
        y + (side === 'top' ? 32 : side === 'bottom' ? height - 116 : (height - 84) / 2),
      ),
      width: 168,
      height: 84,
    })
  }
  function closeCue() {
    dragCue?.w.destroy()
    dragCue = undefined
  }
  function panic() {
    playback.releaseStandby()
    disableEdgeFiles()
    closeCue()
    shareGeneration++
    revokeSharing(control, sessions, files)
    state()
  }
  function reset() {
    playbackMonitor = undefined
    displayStatus = ''
    clipboardPeer = undefined
    selection = []
    selectionId++
    control.pointerTiming = undefined
    control.recenterTiming = undefined
    control.peerDisplay = undefined
    control.remote = undefined
    clipStatus = ''
    localClip = remoteClip = false
    if (clips) clips.active = false
    clips = undefined
    links.clear()
    files.reset()
    panic()
  }
  link.onState = () => {
    if (wasOnline !== link.online) {
      // A pending Finder selection must never go to a newly connected peer.
      discardShortcut?.()
      wasOnline = link.online
      if (!wasOnline) {
        reset()
        load = new LoadGuard()
        peerBusy = false
        for (const s of sessions) s.control.disconnect()
        control.disconnect()
        if (shortcut) globalShortcut.unregister(releaseKey)
        shortcut = false
      } else {
        warn = ''
        shortcut = globalShortcut.register(releaseKey, panic)
        control.start()
        applyFileDrag()
        control.advertise()
      }
    }
    state()
  }
  function clipboardSession() {
    if (!localClip || !remoteClip) {
      if (clips) clips.active = false
      clips = undefined
      clipStatus = ''
      return
    }
    if (clips) return
    const session = systemClipboard(
      (data) => link.send('clip', data),
      () => control.clipboardVersion(),
    )
    clips = session
    session.status = (next) => {
      if (session !== clips || clipStatus === next) return
      clipStatus = next
      state()
    }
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
  // Poll a small native counter, not clipboard data. Read the payload only on change.
  setInterval(() => {
    if (clips) void sync()
  }, 90)
  function excluded(id: string) {
    return (
      sessions.some((s) => s.sourceId === id) ||
      BrowserWindow.getAllWindows().some(
        (w) =>
          w.getMediaSourceId().split(':')[1] === id.split(':')[1] &&
          w.getTitle() !== 'Span test pattern',
      )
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
    if (!link.online || !canShare() || !peer) return
    const generation = ++shareGeneration
    try {
      const source = (await sources()).find((s) => s.id === request.id && !excluded(s.id))
      if (shareGeneration !== generation || !link.online || link.peer !== peer || !canShare())
        return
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
        playback.releaseStandby()
        return warning('Window dragging stopped. Check permissions and the emergency shortcut.')
      }

      availableSession(sessions, admissionLimit())?.share(
        source,
        request,
        drop,
        playbackOnDrop()
          ? 'playback'
          : saved.moveAsideOnDrop === false && playbackMonitor === undefined
            ? 'visible'
            : 'aside',
      )
    } catch {
      warning('Unable to capture. Check Screen Recording and restart Span.')
    }
  }
  let prompting = false
  control.offer = async (drop) => {
    const { id } = drop
    const returning = sessions.find((s) => s.viewerId === id && id !== 0)
    if (returning) return returning.finish()
    if (prompting) return
    prompting = true
    const generation = shareGeneration
    try {
      if (!canShare()) return
      if (!control.shareDrag) return
      const source = (await sources()).find(
        (s) => Number(s.id.split(':')[1]) === id && !excluded(s.id),
      )
      if (!canShare() || !link.online || !control.shareDrag || generation !== shareGeneration)
        return
      if (!source)
        return warning('Window unavailable. Check Screen Recording or choose a window manually.')
      const peer = link.peer
      if (control.directDrag && control.available && shortcut)
        return await share({ id: source.id, name: source.name, input: true }, drop)
      const result = await dialog.showMessageBox({
        message: 'Share ' + source.name + ' with the paired device?',
        detail:
          'Sound stays here unless you choose to move all sound from this app. ' +
          (mac ? 'Moving requires macOS 14.2 or later.' : 'Moving uses VB-CABLE.'),
        buttons: ['Cancel', 'Share window', 'Share and move app sound'],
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
            audio: result.response === 2 ? 'move' : 'local',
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
    if (op === 'windowBusy') {
      if (typeof data === 'boolean' && peerBusy !== data) {
        peerBusy = data
        state()
      }
      return
    }
    routeWindow(sessions, link, op, data, admissionLimit())
  }
  ipcMain.on('send', ({ sender }, op, data) => {
    if (sender === control.portal?.webContents && op === 'portal') return control.forward(data)
    if (sender === wc) {
      if (op === 'quit') return app.quit()
      if (op === 'ready') {
        state()
        wc.send('update', 'transfer', files.state())
      }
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

    sessions.find((s) => s.video?.wc === sender)?.ipc(sender, op, data)
  })
  ipcMain.on('drop', ({ sender }, paths, png) => {
    if (!link.online) return
    if (sender !== wc) {
      if (!landing?.accepts(sender) || !control.fileDrag) return
      control.dropZone()
      if (png instanceof Uint8Array) return files.offerPng(png, true)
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
    files.offer(paths, sender !== wc)
  })
  ipcMain.handle('call', async ({ sender }, op, data) => {
    if (sender !== wc) return
    warn = ''
    if (op === 'fileDrag' && typeof data === 'boolean') {
      saved.fileDrag = data
      applyFileDrag()
      save()
    }
    if (op === 'moveAsideOnDrop' && typeof data === 'boolean') {
      playbackMonitor = undefined
      saved.moveAsideOnDrop = data
      save()
    }
    if (
      op === 'playbackMonitor' &&
      link.online &&
      !playbackOnDrop() &&
      desk.isFocused() &&
      !control.receiving &&
      !control.portal &&
      extraDisplays().some((d) => d.id === data)
    )
      playbackMonitor = data
    if (
      op === 'playbackOnDrop' &&
      playbackBuild &&
      desk.isFocused() &&
      !control.receiving &&
      !control.portal &&
      typeof data?.enabled === 'boolean'
    ) {
      saved.playbackOnDrop = data.enabled
      if (data.enabled) playbackMonitor = undefined
      save()
      if (!data.enabled) {
        playback.releaseStandby()
        for (const s of sessions) s.control.playback.stop()
      } else if (data.session && data.session === current().token) current().startPlayback()
    }
    if (op === 'explorer' && desk.isFocused() && !control.receiving && typeof data === 'boolean') {
      configureExplorer(data)
    }
    if (
      (op === 'sendSelection' || op === 'clearSelection') &&
      selection.length &&
      data === selectionId
    ) {
      if (op === 'sendSelection') {
        if (!link.online || !desk.isFocused() || control.receiving) return
        files.offer(selection)
      }
      selection = []
      selectionId++
    }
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
    if (op === 'network' && !helperFailed() && !link.pausedByLock) {
      link.enabled = !link.enabled
      link.peers.clear()
      link.disconnect()
    }
    if (op === 'fixture') panel('fixture', { width: 800, height: 540 })
    if (
      !mac &&
      desk.isFocused() &&
      !control.receiving &&
      !control.portal &&
      (op === 'cableGuide' || op === 'volumeMixer' || op === 'driverGuide')
    ) {
      const url =
        op === 'cableGuide'
          ? 'https://vb-audio.com/Cable/'
          : op === 'driverGuide'
            ? 'https://github.com/VirtualDrivers/Virtual-Display-Driver'
            : 'ms-settings:apps-volume'
      await shell.openExternal(url).catch(() => warning('Could not open Windows setup.'))
      return
    }
    if (link.online) {
      if (!mac && desk.isFocused() && !control.receiving && !control.portal) {
        if (op === 'checkDisplay' && control.available) control.write('displaystatus')
        if (op === 'displaySettings') {
          await shell
            .openExternal('ms-settings:display')
            .catch(() => warning('Could not open display setup.'))
        }
      }
      if (op === 'saveDrops' && typeof data === 'boolean') {
        if (!data) files.saveDrops()
        else if (desk.isFocused() && !control.receiving && !control.portal && !files.savingDrops)
          files.saveDrops(app.getPath('downloads'))
      }
      if (op === 'pick' && !canShare()) return []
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

      const target = sessions.find((s) => s.token && s.token === data?.session)
      if (target) {
        if (op === 'playbackNow' && playbackOnDrop() && desk.isFocused()) target.startPlayback()
        if (op === 'selectWindow') selected = target.slot
        if (op === 'stop' || typeof data.enabled === 'boolean') target.settings(op, data.enabled)
      }
      if (op === 'showViewer' && target?.video && !target.video.sender) {
        const video = target.video
        if (video.w.isMinimized()) video.w.restore()
        video.w.show()
        video.w.focus()
      }
      if (op === 'png') files.offerPng(data)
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
        playback.releaseStandby()
        if (data === true) {
          const peer = link.peer
          const canControl = control.available && shortcut && permissions()
          const prepare = !mac && canControl && playbackOnDrop()
          const choice = await dialog
            .showMessageBox(desk, {
              message: 'What should happen when you drop a window at the paired edge?',
              detail: canControl
                ? 'Release within 24 pixels of the edge. Direct sharing lets the paired device see and control each window dropped there until disconnect. System audio stays off.' +
                  (prepare
                    ? '\n\nWindows may blink when a display connects or disconnects. Keeping it ready avoids switching displays on each drop and return.'
                    : '')
                : 'Span will ask before sharing each window. Direct control requires capture and input permissions and the release shortcut.',
              ...(prepare
                ? {
                    checkboxLabel: 'Keep the virtual display ready while Window dragging is on',
                    checkboxChecked: true,
                  }
                : {}),
              buttons: canControl
                ? ['Cancel', 'Ask each time', 'Share and allow control']
                : ['Cancel', 'Ask each time'],
              defaultId: 1,
              cancelId: 0,
            })
            .catch(() => ({ response: 0, checkboxChecked: false }))
          if (attempt !== shareGeneration || !link.online || link.peer !== peer) return state()
          control.directDrag = canControl && choice.response === 2 && control.available
          control.shareDrag = choice.response === 1 || control.directDrag
          if (control.shareDrag) dragCue = fileTarget(!!link.peer?.mac, true)
          if (
            control.shareDrag &&
            prepare &&
            choice.checkboxChecked &&
            playbackOnDrop() &&
            control.available &&
            shortcut &&
            !control.receiving &&
            !control.portal
          )
            playback.prepare(screen.getAllDisplays(), link.windowLimit)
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
      if (op === 'display' && screen.getAllDisplays().some((d) => physical(d) && d.id === data)) {
        control.release()
        saved.display = control.display = data
        if (playbackMonitor === data) playbackMonitor = undefined
        save()
        control.advertise()
      }
    }
    state()
  })
  setInterval(() => {
    if (wc.isDestroyed()) return
    if (
      link.online &&
      load.sample(undefined, mac ? powerMonitor.getCurrentThermalState() : 'unknown', speed)
    ) {
      link.send('windowBusy', load.busy)
      state()
    }
    wc.send('update', 'metrics', {
      ...current().metrics,
      ...resources(),
      pointer: control.pointerTiming,
      recenter: control.recenterTiming,
      windowDrop: control.shareDrag ? control.drag.lastResult : '',
    })
  }, 1500)
  const changed = (restore = true) => {
    displayStatus = ''
    if (playback.expected(screen.getAllDisplays())) return state()
    if (restore) playback.releaseStandby()
    if (restore) playbackMonitor = undefined
    if (restore) for (const s of sessions) s.restore()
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
  powerMonitor.on('resume', () => link.recover())
  powerMonitor.on('unlock-screen', () => {
    if (!quitting && !helperFailed()) link.unlock()
  })
  powerMonitor.on('lock-screen', () => link.lock())
  let draining = false
  app.on('before-quit', (event) => {
    if (draining) return event.preventDefault()
    if (quitting) return
    quitting = true
    const closed = playback.whenClosed()
    playback.releaseStandby()
    link.close()
    files.reset()
    for (const s of sessions) s.control.playback.stop()
    globalShortcut.unregisterAll()
    tray.destroy()
    const stopHelpers = () => {
      for (const s of sessions) s.control.stop()
      control.stop()
    }
    if (!pending && !closed) return stopHelpers()
    event.preventDefault()
    draining = true
    void Promise.all([pending, closed]).then(() => {
      stopHelpers()
      draining = false
      app.quit()
    })
  })
  wc.on('render-process-gone', () => app.quit())
  await link.start()
  state()
}
if (!testing && !claimInstance()) app.quit()
else
  app
    .whenReady()
    .then(async () => {
      if (testing && process.argv.includes('--permissions')) {
        if (mac) {
          if (!app.isPackaged) throw Error('Expected packaged Span')
          if (process.argv.includes('--finder-test')) {
            // No network or file access. Check what AppKit delivered, not just
            // NSPerformService's return value (it can succeed on timeout).
            watchSelection((paths) => {
              const ok =
                paths.length === 2 && paths[0] === '/tmp/Span one.txt' && paths[1] === '/tmp/猫.png'
              if (ok) console.log('Verified Finder service delivery')
              app.exit(ok ? 0 : 1)
            })
            setTimeout(() => app.exit(2), 30000)
            return
          }
          watchSelection(() => {})
        }
        console.log(
          JSON.stringify({
            screen: permissions(),
            accessibility: !mac || systemPreferences.isTrustedAccessibilityClient(false),
          }),
        )
        app.exit(0)
        return
      }
      capturePolicy()
      if (testing && process.argv.includes('--lan-test')) return lanTest()
      if (
        testing &&
        process.env.GITHUB_ACTIONS === 'true' &&
        process.argv.includes('--clipboard-test')
      ) {
        const local = new Control(new Link(await identity(), true))
        local.start()
        try {
          await checkClipboard(() => local.clipboardVersion())
        } finally {
          local.stop()
        }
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
