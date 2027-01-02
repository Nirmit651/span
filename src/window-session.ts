import { randomUUID } from 'node:crypto'
import { screen, shell } from 'electron'
import { appAudio, audioMode, type AudioMode } from './audio.ts'
import { browserPath, tabAudio } from './tab-audio.ts'
import { viewerBounds, type Drop } from './drag.ts'
import { canForwardInput, directSDP, resizeCommand, usesMediaPort } from './input.ts'
import { type Control } from './edge.ts'
import type { FileQueue } from './files.ts'
import { PORT, type Link } from './link.ts'
import { mac, mediaPanel } from './media.ts'
import { videoRate, type LoadGuard } from './capacity.ts'

// Keep the window, native target, input grants, capture and timers together.
// Window titles stay local. The peer only sees a random session token.
export function windowSession(
  slot: number,
  control: Control,
  host: {
    desktop: Control
    load?: () => LoadGuard
    state: () => void
    warning: (text: string) => void
    clearInputWarning: () => void
    shortcut: () => boolean
    canUsePlayback: () => boolean
    parkingPoint?: () => Electron.Point | { display: number } | undefined
    begin: (slot: number) => number
    end: () => void
    requestSound: (title: string, signal: AbortSignal) => Promise<'application' | 'move' | 'local'>
  },
) {
  const { desktop, state, warning } = host
  const { link } = desktop
  let viewerId = 0,
    mediaSlot = slot,
    sourceId = '',
    title = '',
    generation = 0
  let video: ReturnType<typeof mediaPanel> | undefined
  let audioPipe: ReturnType<typeof appAudio> | undefined
  let audioWindow = 0
  let soundEnabled = false
  let moveApp = false
  let tabSound = false
  let tabLive = false
  let chooserTag = ''
  function showChooser() {
    if (!video?.sender || !tabSound || !chooserTag) return
    const version = soundVersion
    control.showChooser(audioWindow, chooserTag, () => !!chooserTag && version === soundVersion)
  }
  let browser: string | undefined
  control.browserOwner = (id, name) => {
    if (!id || id !== audioWindow || !video?.sender) return
    browser = browserPath(name)
    state()
  }
  let soundVersion = 0
  let soundReady = false
  let asked = false
  let consent: AbortController | undefined
  function parkCommand() {
    const point = host.parkingPoint?.()
    if (point && 'display' in point) return 'displaypark ' + slot + ' ' + point.display
    if (point) return 'displaypark ' + slot + ' ' + point.x + ' ' + point.y
    return slot ? 'park' + (slot + 1) : 'park'
  }
  let arrival: number | undefined
  let parkOnDisplay = false
  let resumeOnMinimize: 'playback' | 'aside' | undefined
  if (!mac)
    control.playback.unavailable = () => {
      if (video?.sender && !control.failed && !control.parked && !resizeWindow && host.shortcut())
        control.write(parkCommand())
    }
  function moveAside() {
    if (!parkOnDisplay) return
    parkOnDisplay = false
    // A second helper may still be starting. The native move verifies permissions.
    if (!control.failed && !resizeWindow && !control.playback.phase) control.write(parkCommand())
  }
  let token = '',
    status = '',
    metrics = {},
    controlWindow = false,
    resizeWindow = false,
    remoteInput = false,
    nextResize = 0
  let deadline: NodeJS.Timeout | undefined
  let watch: NodeJS.Timeout | undefined
  let keyboardBlocked = false
  let sourceHidden = false
  let captureEnded = false
  let refreshId = 0
  let refresh: { pending: boolean; retried: boolean } | undefined
  let mediaInterrupted = false
  let viewerInterrupted = false
  let viewerPaused = false
  const crossing = () => desktop.receiving || !!desktop.portal
  const blockedVideo = () =>
    crossing() || sourceHidden || mediaInterrupted || viewerInterrupted || viewerPaused
  function updateRecovery() {
    if (!video?.sender) return
    if (blockedVideo()) control.write('reset')
    announceControl()
  }
  control.keyboardBlocked = (blocked) => {
    if (!video?.sender || !controlWindow || keyboardBlocked === blocked) return
    keyboardBlocked = blocked
    link.send('keyboardBlocked', { token, value: blocked })
    if (!blocked) host.clearInputWarning()
  }
  function announceControl() {
    if (!controlWindow || blockedVideo()) keyboardBlocked = false
    if (video?.sender) {
      const value = controlWindow && control.available && !blockedVideo()
      link.send('access', { token, value, parked: value && control.parked })
    }
  }
  control.changed = () => {
    if (!control.available && (controlWindow || resizeWindow)) {
      controlWindow = resizeWindow = false
    }
    if (video?.sender) announceControl()
    state()
  }
  function setAppSound(mode: 'local' | 'application' | 'move' | 'tab') {
    const enabled = mode !== 'local'
    const tab = mode === 'tab'
    if (!video?.sender || !audioWindow || !soundReady) return
    if (tab && !browser) return
    consent?.abort()
    consent = undefined
    if (enabled && sourceHidden) {
      if (!soundEnabled) {
        moveApp = false
        status = 'Sharing one window'
        link.send('soundDeclined', { token })
        link.send('soundOffered', { token })
      }
      warning('Restore the original before sharing app sound.')
      return
    }
    const returning = soundEnabled
    chooserTag = ''
    tabLive = false
    tabSound = enabled && tab
    moveApp = mode === 'move'
    soundEnabled = enabled
    audioPipe?.close()
    audioPipe = undefined
    status = tabSound
      ? 'Choose a tab in your browser'
      : moveApp
        ? 'Sending app sound to the other computer'
        : enabled
          ? 'Sharing one window with app audio'
          : 'Sharing one window'
    video.wc.send('update', 'appSound', {
      version: ++soundVersion,
      enabled,
      tab: tabSound,
      move: moveApp,
    })
    link.send('soundActive', { token, value: enabled && !tabSound, tab: tabSound, canReturn: true })
    if (returning && !enabled) {
      asked = false
      link.send('soundOffered', { token })
    }
    state()
  }
  async function requestSound() {
    if (!video?.sender || !audioWindow || !soundReady || asked || soundEnabled) return
    if (sourceHidden) {
      // A request can cross the visibility update. Keep consent available on restore.
      link.send('soundDeclined', { token })
      link.send('soundOffered', { token })
      return
    }
    asked = true
    // The browser's per-tab picker is the local grant. Never fall back to
    // application audio if the user cancels it.
    if (browser) return setAppSound('tab')
    const current = video
    const pending = (consent = new AbortController())
    const timeout = setTimeout(() => pending.abort(), 30000)
    const approved = await host.requestSound(title, pending.signal).catch(() => 'local' as const)
    clearTimeout(timeout)
    if (current !== video || pending !== consent) return
    consent = undefined
    if (approved !== 'local' && !pending.signal.aborted && !sourceHidden) setAppSound(approved)
    else link.send('soundDeclined', { token })
  }
  function finish(notify = true) {
    const old = video
    if (!old) return
    consent?.abort()
    consent = undefined
    asked = false
    audioWindow = 0
    soundReady = soundEnabled = tabSound = tabLive = moveApp = false
    chooserTag = ''
    browser = undefined
    audioPipe?.close()
    audioPipe = undefined
    video = undefined
    mediaSlot = slot
    const dragged = desktop.drag.windowId
    if (dragged && (dragged === viewerId || dragged === Number(sourceId.split(':')[1]))) {
      if (desktop.drag.ready) desktop.dragHint(false)
      desktop.drag.cancel()
    }
    viewerId = 0
    arrival = undefined
    parkOnDisplay = false
    resumeOnMinimize = undefined
    clearTimeout(deadline)
    clearInterval(watch)
    if (notify) link.send('stop', { token })
    token = status = ''
    sourceId = title = ''
    nextResize = 0
    host.clearInputWarning()
    keyboardBlocked = false
    sourceHidden = captureEnded = false
    refresh = undefined
    mediaInterrupted = viewerInterrupted = viewerPaused = false
    control.sourceStatus = () => {}
    metrics = {}
    control.write('reset')
    if (old.sender) control.write(mac ? 'return' : 'unpark')
    if (control !== desktop) control.disconnect()
    if (!old.w.isDestroyed()) old.w.destroy()
    controlWindow = resizeWindow = remoteInput = false
    host.end()
  }
  function openVideo(
    id: string,
    source?: Electron.DesktopCapturerSource | Electron.WebFrameMain,
    audio: AudioMode = 'local',
    along?: number,
    existing?: Electron.Rectangle[],
  ) {
    generation = host.begin(slot)
    desktop.release()
    desktop.crossing.reset(true)
    token = id
    const edge = typeof along === 'number' && along >= 0 && along <= 1 ? along : undefined
    const position =
      !source && (edge !== undefined || existing)
        ? viewerBounds(desktop.monitor.workArea, desktop.side, edge ?? 0.5, existing?.[0], existing)
        : undefined
    const current = (video = mediaPanel(source, audio === 'system', false, position, mediaSlot))
    if (source && 'id' in source) {
      sourceId = source.id
      title = source.name
      control.start()
      const id = Number(source.id.split(':')[1])
      control.target(id)
      if (audio !== 'system') audioWindow = id
      moveApp = audio === 'move'
      soundEnabled = audio === 'application' || moveApp
    }
    const sharing =
      'Sharing one window' +
      (audio === 'system' ? ' and all system audio' : soundEnabled ? ' with app audio' : '')
    status = source ? sharing : 'Receiving one window'

    const end = () => {
      if (video === current) finish()
    }
    if (source && 'id' in source) {
      const currentGeneration = generation
      let lastReply = Date.now()
      control.sourceStatus = (reply, visibility) => {
        if (current !== video || currentGeneration !== reply) return
        lastReply = Date.now()
        const minimized = !mac && visibility === 'minimized'
        if (visibility !== 'visible' && visibility !== 'hidden' && !minimized) {
          end()
          return warning(
            'Sharing stopped because the original closed or could no longer be identified.',
          )
        }
        const hidden = minimized || visibility === 'hidden'
        // Capture can end before the next minimize poll.
        // Only a verified hidden original may wait for capture to resume.
        if (captureEnded && !hidden) {
          end()
          return warning('Capture ended')
        }
        captureEnded = false
        if (sourceHidden !== hidden) {
          sourceHidden = hidden
          if (hidden) {
            refresh = undefined
            control.write('reset')
            // Minimizing immediately after Share can prevent the first frame acknowledgement.
            if (!mac) moveAside()
            current.wc.send('update', 'refreshCapture', false)
          } else refresh = { pending: true, retried: false }
          announceControl()
          link.send('sourceHidden', { token, value: hidden })
          state()
        }
        // Retry once after Show original or a failed display move. A cloaked
        // desktop, stale source or explicit stop must never re-show the window.
        if (
          minimized &&
          resumeOnMinimize &&
          !control.parked &&
          !control.playback.phase &&
          control.available &&
          host.shortcut() &&
          !resizeWindow &&
          !crossing()
        ) {
          const mode = resumeOnMinimize
          resumeOnMinimize = undefined
          if (mode === 'playback') startPlayback(true)
          else control.write(parkCommand())
        }
        // A just-restored window may be visible before the OS can capture it.
        // Each attempt requires a fresh native check of the same owner and window.
        if (!hidden && !viewerPaused && refresh?.pending) {
          refresh.pending = false
          current.wc.send('update', 'refreshCapture', ++refreshId)
        }
      }
      watch = setInterval(() => {
        if (Date.now() - lastReply > 5000) {
          end()
          return warning('Window checks stalled. Restart Span before sharing again.')
        }
        control.write('source ' + currentGeneration)
        if (control.parked && control.available) control.write('maintain')
      }, 400)
    }
    current.w.on('closed', end)
    current.wc.on('render-process-gone', end)
    if (!source) {
      const pause = (value: boolean) => {
        if (current !== video) return
        if (value) mediaInterrupted = true
        current.wc.send('update', 'viewerPaused', value)
        link.send('pause', { token, value })
        state()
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
        'Stream timed out. Close other Span tests, check UDP ports 47622–47631 and restore the original window.',
      )
    }, 20000)
    state()
    return current
  }

  function startPlayback(recoverMinimize = false) {
    if (
      !video?.sender ||
      !sourceId ||
      !host.canUsePlayback() ||
      control.playback.phase ||
      control.failed ||
      !desktop.available ||
      !host.shortcut() ||
      resizeWindow ||
      (sourceHidden && !recoverMinimize) ||
      desktop.receiving ||
      desktop.portal
    )
      return false
    // The window helper may still be starting. Queue placement after its
    // target command. The native helper checks Accessibility before moving.
    parkOnDisplay = false
    if (!mac && !recoverMinimize) resumeOnMinimize = 'playback'
    desktop.release()
    if (!mac && recoverMinimize) control.write('rememberzoom')
    control.playback.start(screen.getAllDisplays(), undefined, link.windowLimit)
    return true
  }
  function share(
    source: Electron.DesktopCapturerSource | Electron.WebFrameMain,
    request: { audio?: AudioMode; input?: boolean; resize?: boolean },
    drop?: Drop,
    placement: 'visible' | 'aside' | 'playback' = 'visible',
  ) {
    const shortcut = host.shortcut()
    openVideo(randomUUID(), source, audioMode(request.audio))
    controlWindow = request.input === true && desktop.available && shortcut
    resizeWindow = request.resize === true && desktop.available && shortcut
    if (drop) {
      arrival = drop.along
      const size = drop.snapped ? [drop.snapped.width, drop.snapped.height] : []
      control.write(
        ['restore', Math.round(drop.origin.x), Math.round(drop.origin.y), ...size].join(' '),
      )
    }
    if (placement === 'playback' && (drop || !mac) && !resizeWindow && !startPlayback())
      warning(
        mac
          ? 'Sharing in place. Check Accessibility and the emergency shortcut.'
          : 'Sharing in place. Check the emergency shortcut and window placement settings.',
      )
    parkOnDisplay =
      placement === 'aside' &&
      (!!drop || !mac || !!host.parkingPoint?.()) &&
      desktop.available &&
      shortcut &&
      !resizeWindow
    state()
  }
  function receive(op: string, data: any, existing?: Electron.Rectangle[]) {
    const d = data.value
    if (op === 'signal' && d && typeof d.sdp === 'string' && d.sdp.length < 100000) {
      if (d.type !== 'offer' && d.type !== 'answer') return
      d.sdp = directSDP(d.sdp, link.peer!.ip)
      const wireSlot = d.type === 'offer' ? (data.slot ?? 0) : mediaSlot
      if (!usesMediaPort(d.sdp, PORT + 2 * wireSlot + (d.type === 'offer' ? 1 : 2))) {
        link.send('stop', { token: data.token })
        if (video && data.token === token) finish(false)
        return warning(
          'Unexpected media port. Update both devices and check UDP ports 47622–47631.',
        )
      }
      if (d.type === 'offer') {
        if (video || desktop.receiving || desktop.portal)
          return link.send('stop', { token: data.token })
        mediaSlot = wireSlot
        openVideo(data.token, undefined, 'local', data.along, existing).signal(d)
      } else if (d.type === 'answer' && video?.sender && data.token === token) {
        video.signal(d)
        announceControl()
      }
      return
    }
    if (!video || data.token !== token) return
    if (op === 'presented' && video.sender && audioWindow && !soundReady) {
      soundReady = true
      if (soundEnabled) {
        soundEnabled = false
        setAppSound(moveApp ? 'move' : 'application')
      } else {
        link.send('soundOffered', { token })
        state()
      }
    }
    if (op === 'requestSound' && video.sender) {
      if (crossing()) link.send('soundOffered', { token })
      else void requestSound()
    }
    if (op === 'returnSound' && video.sender && soundReady && soundEnabled) setAppSound('local')
    if ((op === 'soundOffered' || op === 'soundDeclined') && !video.sender)
      video.wc.send('update', op)
    if (
      op === 'showOriginal' &&
      video.sender &&
      controlWindow &&
      control.available &&
      control.parked &&
      !blockedVideo()
    ) {
      parkOnDisplay = false
      if (!mac) resumeOnMinimize = control.playback.phase === 'playing' ? 'playback' : 'aside'
      control.write('unpark')
    }
    if (op === 'soundActive' && !video.sender && typeof d === 'boolean') {
      const pcm =
        d &&
        (data.tab === true || data.canReturn === true) &&
        Number.isSafeInteger(data.pcm) &&
        data.pcm > 0 &&
        data.pcm <= 0xffffffff
      video.wc.send('update', 'tabSound', pcm ? data.pcm : data.tab === true)
      video.wc.send('update', 'soundActive', d && !data.tab && data.canReturn === true ? 'app' : d)
    }
    if (op === 'presented' && video.sender) moveAside()
    if (op === 'access' && !video.sender && typeof d === 'boolean') {
      remoteInput = d
      video.wc.send('update', 'access', d)
      video.wc.send('update', 'parked', d && data.parked === true)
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
      state()
    }
  }

  function ipc(sender: Electron.WebContents, op: string, data: any) {
    if (!video || sender !== video.wc) return
    if (op === 'outputSettings') {
      if (!video.sender && !crossing() && video.w.isFocused()) {
        const url = mac
          ? 'x-apple.systempreferences:com.apple.Sound-Settings.extension'
          : 'ms-settings:apps-volume'
        void shell.openExternal(url).catch(() => warning('Could not open sound settings.'))
      }
      return
    }
    if (
      !video.sender &&
      !crossing() &&
      video.w.isFocused() &&
      (op === 'requestSound' || op === 'returnSound' || (op === 'showOriginal' && remoteInput))
    ) {
      link.send(op, { token })
      return
    }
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
      (data === soundVersion ||
        ((tabSound || moveApp) && data?.pcm === true && data.version === soundVersion)) &&
      !audioPipe
    ) {
      if (sourceHidden) {
        setAppSound('local')
        return warning('Restore the original before sharing app sound.')
      }
      if (tabSound) {
        if (!browser) return setAppSound('local')
        const version = soundVersion
        audioPipe = tabAudio(
          video.wc,
          browser,
          title || 'Window ' + (slot + 1),
          version,
          () => {
            if (!video?.sender || soundVersion !== version || !tabSound) return
            chooserTag = ''
            tabLive = true
            status = 'Sharing one window with tab audio'
            link.send('soundActive', {
              token,
              value: true,
              tab: true,
              pcm: data?.pcm ? version : undefined,
            })
            state()
          },
          (failed) => {
            if (!video?.sender || soundVersion !== version || !tabSound) return
            setAppSound('local')
            if (failed) warning('Tab audio unavailable. Check the browser and try again.')
          },
          (tag) => {
            if (!video?.sender || soundVersion !== version || !tabSound) return
            chooserTag = tag
            showChooser()
            state()
          },
          (tag) => {
            if (video?.sender && soundVersion === version && tabSound)
              control.write('minimizeChooser ' + audioWindow + ' ' + tag)
          },
        )
      } else {
        if (moveApp && data?.pcm)
          link.send('soundActive', { token, value: true, canReturn: true, pcm: soundVersion })
        audioPipe = appAudio(video.wc, audioWindow, soundVersion, moveApp)
      }
      return
    }
    if (op === 'audioAck' && data === soundVersion) return audioPipe?.ack()
    if (op === 'ready') {
      video.start()
      if (!video.sender) {
        if (crossing()) video.wc.send('update', 'desktopControl', true)
        mediaInterrupted = video.w.isMinimized()
        if (mediaInterrupted) video.wc.send('update', 'viewerPaused', true)
      }
    }
    if (op === 'stop') {
      finish()
      if (data) warning(data)
      return
    }
    if (op === 'captureEnded' && video.sender && sourceId && !sourceHidden) {
      captureEnded = true
      control.write('source ' + generation)
    }
    if (
      op === 'signal' ||
      (op === 'presented' && !video.sender) ||
      (op === 'resize' && !video.sender) ||
      (op === 'input' &&
        !crossing() &&
        !mediaInterrupted &&
        canForwardInput(video.sender, remoteInput, video.w.isFocused(), data))
    )
      link.send(op, {
        token,
        value: data,
        along: op === 'signal' ? arrival : undefined,
        slot: op === 'signal' ? mediaSlot : undefined,
      })
    if (
      op === 'refreshFailed' &&
      video.sender &&
      refresh &&
      !refresh.pending &&
      data === refreshId
    ) {
      if (!refresh.retried) refresh = { pending: true, retried: true }
      else {
        refresh = undefined
        warning('Video could not refresh. Bring the original into view or share the window again.')
      }
    }
    if (op === 'audioUnavailable' && !video.sender) {
      link.send('returnSound', { token })
      return
    }
    if (op === 'audioUnavailable' && video.sender) {
      if (audioWindow) {
        if (!soundEnabled || data !== soundVersion) return
        const moving = moveApp
        setAppSound('local')
        if (moving)
          return warning(
            mac
              ? 'Could not move app sound. Start playback first and check system audio permission on macOS 14.2 or later.'
              : 'Could not move app sound. Start playback first. Check Settings → Optional Windows drivers and the app’s output in Windows Volume mixer.',
          )
      } else status = 'Sharing one window'
      warning('Audio unavailable. Sharing video only.')
    }
    if (op === 'metrics') {
      if (data.frames > 0) clearTimeout(deadline)
      if (!video.sender && !video.w.isMinimized() && !mediaInterrupted)
        host.load?.().observe(metrics, data)
      metrics = data
    }
  }
  function settings(op: string, value: boolean) {
    const shortcut = host.shortcut()
    if (!video?.sender) return
    if (op === 'stop') return finish()
    if (op === 'showChooser' && value) showChooser()
    if (op === 'appSound' && (soundEnabled !== value || tabSound || moveApp))
      setAppSound(value ? 'application' : 'local')
    if (op === 'moveAppSound' && value && !moveApp) setAppSound('move')
    if (op === 'tabSound' && value && !tabSound) setAppSound('tab')
    if (op === 'input') {
      controlWindow = value && control.available && shortcut
      if (!controlWindow) control.write('reset')
      announceControl()
    }
    if (op === 'park' && control.available && shortcut && !control.playback.phase) {
      parkOnDisplay = false
      resumeOnMinimize = undefined
      if (!value) control.write('unpark')
      if (value && !control.parked && !resizeWindow) control.write(parkCommand())
    }
    if (op === 'resize' && !control.parked && !control.playback.phase) {
      resizeWindow = value && control.available && shortcut
      if (resizeWindow) resumeOnMinimize = undefined
    }
  }
  return {
    slot,
    get mediaSlot() {
      return mediaSlot
    },
    get streaming() {
      return (
        !!video && !video.w.isDestroyed() && (video.sender ? !viewerPaused : !video.w.isMinimized())
      )
    },
    desktopChanged() {
      if (video && !video.sender) video.wc.send('update', 'desktopControl', crossing())
      else updateRecovery()
    },
    control,
    receive,
    ipc,
    share,
    startPlayback,
    settings,
    finish,
    get video() {
      return video
    },
    get viewerId() {
      return viewerId
    },
    get token() {
      return token
    },
    get sourceId() {
      return sourceId
    },
    get metrics() {
      return metrics
    },
    get label() {
      return title || 'Window ' + (slot + 1)
    },
    restore() {
      parkOnDisplay = false
      resumeOnMinimize = undefined
      if (video?.sender) control.write('unpark')
    },
    snapshot() {
      return {
        input: controlWindow,
        soundSession: audioWindow && soundReady ? token : '',
        soundEnabled,
        moveApp,
        tabSound,
        tabLive,
        canShowChooser: !!chooserTag,
        canMoveSound: !!browser,
        sourceHidden,
        resize: resizeWindow,
        parked: control.parked,
        onDisplay: control.onDisplay,
        active: !!video,
        sending: !!video?.sender,
        status:
          status + (sourceHidden ? ' · Restore the original or switch back to its desktop.' : ''),

        session: token,
      }
    },
  }
}

// Emergency release and loss of the authenticated connection revoke the same grants.
export function revokeSharing(
  desktop: Control,
  sessions: ReturnType<typeof windowSession>[],
  files: FileQueue,
) {
  files.saveDrops()
  desktop.allow = desktop.shareDrag = desktop.directDrag = desktop.fileDrag = false
  desktop.release()
  desktop.write('reset')
  desktop.advertise()
  for (const session of sessions) session.finish()
}

export function balanceVideo(sessions: ReturnType<typeof windowSession>[], busy: boolean) {
  const rate = videoRate(sessions.filter((s) => s.streaming).length, busy)
  for (const s of sessions) s.video?.setFrameRate(rate)
}

export function availableSession(
  sessions: ReturnType<typeof windowSession>[],
  limit = sessions.length,
) {
  if (!sessions[0]?.control.link.peer?.duplex && sessions.some((s) => s.video && !s.video.sender))
    return
  if (sessions.filter((s) => s.video).length >= limit) return
  return sessions.find(
    (s) => s.slot < limit && !s.video && !s.control.returnPending && !s.control.playback.phase,
  )
}

export function routeWindow(
  sessions: ReturnType<typeof windowSession>[],
  link: Link,
  op: string,
  data: any,
  limit = link.windowLimit,
) {
  if (!data || typeof data.token !== 'string' || !/^[0-9a-f-]{36}$/.test(data.token)) return

  const target = sessions.find((s) => s.token === data.token)
  if (op === 'signal' && data.value?.type === 'offer') {
    const slot = data.slot === undefined ? 0 : data.slot
    if (
      target ||
      !Number.isInteger(slot) ||
      slot < 0 ||
      slot >= Math.min(limit, sessions.length, link.windowLimit) ||
      sessions.filter((s) => s.video).length >= limit ||
      sessions.some((s) => s.video && !s.video.sender && s.mediaSlot === slot) ||
      (!link.peer?.duplex && sessions.some((s) => s.video?.sender))
    ) {
      if (!target) link.send('stop', { token: data.token })
      return
    }
    // Both peers can offer slot zero at the same time. The sender owns the
    // media port pair. A receiver needs only a free local window and its token.
    const preferred = sessions[slot]
    const receiver =
      !preferred.video && !preferred.control.returnPending && !preferred.control.playback.phase
        ? preferred
        : link.peer?.duplex
          ? availableSession(sessions, limit)
          : undefined
    if (!receiver) return link.send('stop', { token: data.token })
    const others = sessions.flatMap((s) => {
      const w = !s.video?.sender && s.video?.w
      return w && !w.isDestroyed() && !w.isMinimized() ? [w.getBounds()] : []
    })
    return receiver.receive(op, data, others.length ? others : undefined)
  }
  target?.receive(op, data)
}
