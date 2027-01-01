import { Link, PORT, identity } from './link.ts'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import {
  command,
  directSDP,
  resizeCommand,
  isEditShortcut,
  keyboardCode,
  usesMediaPort,
} from './input.ts'
import { networkInterfaces } from 'node:os'
import { recoveryDelay } from './capacity.ts'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  session,
  systemPreferences,
  type WebContents,
} from 'electron'
import { join } from 'node:path'
import { nativePath } from './native-path.ts'
export const mac = process.platform === 'darwin'
// Span only loads bundled pages. Avoid Chromium's process-wide mDNS responder.
// The renderer strips interface addresses before signaling (see directSDP).
const disabled = app.commandLine.getSwitchValue('disable-features')
app.commandLine.appendSwitch(
  'disable-features',
  [disabled, 'WebRtcHideLocalIpsWithMdns'].filter(Boolean).join(','),
)
export const avTest = process.argv.includes('--span-test') && process.argv.includes('--av-test')
export const videoOnly = avTest && process.argv.includes('--video-only')
if (
  process.argv.includes('--span-test') &&
  process.argv.includes('--video-only') &&
  (!avTest || process.argv.includes('--pcm-test') || process.argv.includes('--delay-audio'))
)
  throw Error('Use --video-only with --av-test and no audio options')
const measureAv = avTest && process.argv.includes('--measure')
const switchTest = avTest && process.argv.includes('--switch-test')
const backgroundTest = avTest && process.argv.includes('--background')
const speakerTest =
  avTest && process.argv.includes('--speaker-test') && !process.argv.includes('--lan-test')
const listenTest =
  speakerTest ||
  (avTest && process.argv.includes('--listen-test') && !process.argv.includes('--lan-test'))
if (mac && backgroundTest) app.setActivationPolicy('prohibited')
export function resources() {
  const rows = app.getAppMetrics()
  return {
    cpu: Math.round(rows.reduce((v, r) => v + r.cpu.percentCPUUsage, 0) * 10) / 10,
    mb: Math.round(rows.reduce((v, r) => v + r.memory.workingSetSize, 0) / 1024),
  }
}
export const permissions = () =>
  !mac || systemPreferences.getMediaAccessStatus('screen') === 'granted'
export function panel(
  file: string,
  options: Electron.BrowserWindowConstructorOptions,
  mediaPort?: number,
) {
  const w = new BrowserWindow({
    ...(!mac ? { icon: join(__dirname, 'span.png') } : {}),
    ...options,
    ...(backgroundTest ? { show: false, focusable: false } : {}),
    webPreferences: {
      offscreen: backgroundTest,
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      devTools: !app.isPackaged,
    },
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.webContents.on('will-attach-webview', (e) => e.preventDefault())
  w.removeMenu()
  if (file === 'media' || file === 'portal') {
    // Keep Edit menu accelerators from consuming shortcuts intended for the peer.
    w.webContents.on('before-input-event', (_, input) => {
      w.webContents.setIgnoreMenuShortcuts(
        isEditShortcut(keyboardCode(input), mac ? input.meta : input.control),
      )
    })
  }
  if (mediaPort) w.webContents.setWebRTCUDPPortRange({ min: mediaPort, max: mediaPort })
  void w.loadFile(join(__dirname, file + '.html'))
  return w
}
export const sources = () =>
  desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })
export function capturePolicy() {
  const s = session.defaultSession
  // Electron's "media" permission covers microphone and camera. Deny it on
  // both the permission check and request paths, even for an approved share.
  const permitted = (wc: WebContents | null, permission: string) =>
    !!wc &&
    ((permission === 'display-capture' && captures.has(wc)) ||
      (permission === 'speaker-selection' && viewers.has(wc)))
  s.setPermissionRequestHandler((wc, permission, cb) => cb(permitted(wc, permission)))
  s.setPermissionCheckHandler((wc, permission) => permitted(wc, permission))
  s.setDisplayMediaRequestHandler((req, cb) => {
    const entry = [...captures.entries()].find(
      ([wc]) => !wc.isDestroyed() && wc.mainFrame === req.frame,
    )
    if (!entry || !req.videoRequested) return cb(null)
    const { source, audio } = entry[1]
    cb({
      video: source,
      ...(audio && req.audioRequested
        ? { audio: 'id' in source ? ('loopback' as const) : source }
        : {}),
    })
  })
}
const viewers = new WeakSet<WebContents>()
const captures = new Map<
  WebContents,
  { source: Electron.DesktopCapturerSource | Electron.WebFrameMain; audio: boolean }
>()
export function mediaPanel(
  source?: Electron.DesktopCapturerSource | Electron.WebFrameMain,
  audio = false,
  synthetic = false,
  position?: Electron.Rectangle,
  slot = 0,
) {
  const sender = !!source || synthetic
  // Separate fixed ports also let a single host run the sender/receiver diagnostics.
  const port = PORT + slot * 2 + (sender ? 1 : 2)
  const w = panel(
    'media',
    {
      show: !sender,
      // Let the activation click reach the picture on macOS. Input still requires a grant.
      acceptFirstMouse: !sender,
      width: 1024,
      height: 630,
      ...position,
      minWidth: 460,
      minHeight: 260,
      backgroundColor: '#101519',
    },
    port,
  )
  const wc = w.webContents
  if (!sender) viewers.add(wc)
  if (source) captures.set(wc, { source, audio })
  let ready = false
  let frameRate = 60
  let pendingRate: NodeJS.Timeout | undefined
  const setFrameRate = (rate: number) => {
    if (rate === frameRate || wc.isDestroyed()) return
    const delay = sender ? recoveryDelay(slot, frameRate, rate) : 0
    frameRate = rate
    if (!ready) return
    clearTimeout(pendingRate)
    const apply = () => {
      if (!wc.isDestroyed()) wc.send('update', 'videoRate', rate)
    }
    if (delay) pendingRate = setTimeout(apply, delay)
    else apply()
  }
  let queued: unknown
  const signal = (data: unknown) => {
    if (ready) wc.send('update', 'signal', data)
    else queued = data
  }
  const start = () => {
    if (ready) return
    ready = true
    wc.send('update', 'start', {
      sender,
      frameRate,
      nativeWindow: !!source && 'id' in source,
      audio,
      allowAppSound: (!!source && !audio) || (synthetic && switchTest),
      switchTest,
      synthetic,
      avTest,
      listenTest,
      speakerTest,
      videoOnly,
      pcmTest: listenTest || (avTest && process.argv.includes('--pcm-test')),
      delayMs: process.argv.includes('--delay-audio') ? 200 : 0,
      // The throughput benchmark intentionally starts at full resolution.
      // A paired sync run must exercise the same initial encoding as a real share.
      measure:
        process.argv.includes('--lan-test') &&
        process.argv.includes('--measure') &&
        !process.argv.includes('--paired-sync'),
      traceStartup:
        avTest && process.argv.includes('--lan-test') && process.argv.includes('--measure'),
    })
    if (queued) signal(queued)
  }
  w.on('closed', () => {
    clearTimeout(pendingRate)
    captures.delete(wc)
  })
  return { w, wc, start, signal, sender, port, setFrameRate }
}

export function logMarker(index: number, offset: { expected: number; observed: number }) {
  console.log('Decoded marker', index, 'audio minus video (ms)', offset.expected)
  console.log('Observed marker', index, 'audio minus flash (ms)', offset.observed)
}

export async function smoke(native: boolean) {
  if (listenTest && (backgroundTest || videoOnly || switchTest || measureAv))
    throw Error('Run the listening check on its own with npm run av -- --listen-test')
  if (avTest && (native || process.argv.includes('--frame-test')))
    throw Error('Use --av-test by itself')
  const checkResume = process.argv.includes('--resume-test')
  if (switchTest && (videoOnly || measureAv || process.argv.includes('--delay-audio')))
    throw Error('Use --switch-test with --av-test alone or --background')
  if (checkResume && (!videoOnly || measureAv))
    throw Error('Use --resume-test with --av-test --video-only')
  const checkParking = process.argv.includes('--park-test')
  const frame = process.argv.includes('--frame-test')
  const input = process.argv.includes('--check-input')
  if (checkParking && (mac ? native || !frame || !input : !native || frame || input))
    throw Error('Use --park-test with Mac --frame-test --check-input or Windows --native-test')
  const fixture = panel('fixture', { width: 800, height: 540, show: !listenTest })
  const fixtureContents = fixture.webContents
  let finished = false
  const finish = (status: number, reason: string) => {
    if (finished) return
    finished = true
    console.log(reason)
    ipcMain.removeAllListeners('send')
    app.exit(status)
  }
  let stage = 'preparing the test fixture'
  // Hosted audio clocks can run well below real time. Still require all five markers.
  setTimeout(
    () => finish(1, 'Media test timed out while ' + stage),
    listenTest
      ? 180000
      : measureAv
        ? 120000
        : switchTest
          ? 85000
          : avTest || checkParking
            ? 45000
            : 20000,
  )
  let source
  if (native) {
    if (!permissions()) return finish(2, 'Screen Recording permission unavailable')
    const id = fixture.getMediaSourceId().split(':')[1]
    // The native picker may omit a window before Chromium paints its title.
    // Retry only the disposable fixture ID. Never choose the first listed app.
    stage = 'waiting for the native fixture'
    const until = Date.now() + 3500
    while (!source && Date.now() < until && !fixture.isDestroyed()) {
      source = (await sources()).find((s) => s.id.split(':')[1] === id)
      if (!source) await new Promise((resolve) => setTimeout(resolve, 125))
    }
    if (!source) return finish(2, 'Fixture unavailable for capture')
  }
  stage = 'creating local TLS identities'
  const a = new Link(await identity(), true),
    b = new Link(await identity(), true)
  // The isolated placement probe has no peer, control messages or TLS listener.
  // Use existing TLS smoke tests separately to verify the transport.
  if (!checkParking) {
    stage = 'pairing local TLS peers'
    a.onError = b.onError = (reason) => finish(1, 'Local TLS test failed. ' + reason)
    if (process.platform === 'win32' && !process.argv.includes('--tcp-test')) a.pairFixture(b)
    else {
      const port = await b.start()
      await a.start()
      a.connect({ ip: '127.0.0.1', id: b.id, mac }, port)
    }
    while (!a.online || !b.online) {
      if (a.code && a.code === b.code) {
        a.confirm(a.code)
        b.confirm(b.code)
      }
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  stage = 'starting the WebRTC sender'
  const host = mediaPanel(frame ? fixture.webContents.mainFrame : source, frame, !native && !frame),
    client = mediaPanel()
  if (listenTest) client.w.once('closed', () => finish(1, 'Listening check closed'))
  let audible = false
  if (speakerTest)
    client.wc.on('audio-state-changed', () => {
      if (client.wc.isCurrentlyAudible() && !client.wc.isAudioMuted()) audible = true
    })
  const verifyInput = (native || frame) && input
  let restoredForClick = false
  let checkingMinimize = false
  let clicks = 0
  let testingInput = false
  let placement: 'initial' | 'moving' | 'parked' | 'returning' | 'recovered' = 'initial'
  const original = fixture.getBounds()
  const helper =
    verifyInput || checkParking ? spawn(nativePath(mac ? 'input' : 'input.exe')) : undefined
  helper?.on('error', () => finish(1, 'Could not start input helper'))
  function checkMinimize() {
    if (!helper) return finish(1, 'Missing placement helper')
    stage = 'recovering a minimized test window'
    checkingMinimize = true
    fixture.once('minimize', () => {
      fixture.once('restore', () => {
        stage = 'checking decoded motion after minimize recovery'
        setTimeout(() => {
          samples = 0
          min = Infinity
          max = -Infinity
          placement = 'recovered'
        }, 1000)
      })
      setTimeout(() => helper.stdin.write('maintain\n'), 500)
    })
    fixture.minimize()
  }
  if (helper)
    createInterface({ input: helper.stdout }).on('line', (line) => {
      if (line === 'available') return
      if (checkParking && mac && ['parked', 'revealed', 'unparked'].includes(line))
        console.log('Fixture', line, stage)
      if (line === 'permission') return finish(2, 'Accessibility unavailable for the test helper')
      if (checkParking && line === 'parked' && placement === 'moving') {
        const current = fixture.getBounds()
        if (current.x <= original.x || current.y <= original.y)
          return finish(1, 'Fixture did not move aside')
        // Discard frames buffered before the move. Require fresh decoded motion at the new position.
        stage = 'checking motion while parked'
        setTimeout(() => {
          samples = 0
          min = Infinity
          max = -Infinity
          placement = 'parked'
        }, 1000)
        return
      }
      if (checkParking && mac && line === 'revealed' && placement === 'returning') {
        restoredForClick = true
        return
      }
      if (checkParking && mac && line === 'parked' && placement === 'returning' && clicks === 1) {
        checkMinimize()
        return
      }
      if (checkParking && line === 'unparked' && placement === 'returning') {
        if (!checkingMinimize) return finish(1, 'Could not focus or move test surface aside again')
        const restored = fixture.getBounds()
        if (Math.abs(restored.x - original.x) > 2 || Math.abs(restored.y - original.y) > 2)
          return finish(1, 'Original did not return')
        if (mac)
          return finish(
            0,
            'Verified motion, single click, automatic placement, minimize recovery and return',
          )
        return finish(
          0,
          'Verified decoded movement while parked, after minimize recovery and returned original',
        )
      }
      if (line !== 'keyboard ready') finish(1, 'Test helper rejected action: ' + line)
    })
  a.onData = (p) => {
    if (p.op === 'signal') return host.signal(p.data)
    if (checkResume && p.op === 'pause') return host.wc.send('update', 'pause', p.data)
    const activation = frame && p.op === 'input' && p.data.type === 'down' && client.w.isFocused()
    if (!helper || (!fixture.isFocused() && !activation)) return finish(1, 'Fixture lost focus')
    const cmd =
      p.op === 'resize'
        ? resizeCommand(p.data)
        : p.op === 'input'
          ? command(p.data, false, mac)
          : undefined
    if (!cmd) return finish(1, 'Bad test input')
    helper.stdin.write(cmd + '\n')
  }
  b.onData = (p) => {
    if (switchTest && p.op === 'soundActive') client.wc.send('update', 'soundActive', p.data)
    else client.signal(p.data)
  }
  let samples = 0,
    presented = false,
    pulses = 0,
    min = Infinity,
    max = -Infinity
  let resume: 'playing' | 'paused' | 'restoring' | 'resumed' = 'playing'
  let pausedFrames = 0,
    stableSamples = 0,
    suspended = false
  function pause(value: boolean) {
    client.wc.send('update', 'viewerPaused', value)
    b.send('pause', value)
  }
  let audioPhase: 'silent' | 'on' | 'off' | 'restart' = 'silent'
  let previousPackets = 0
  function switchSound(enabled: boolean, version: number) {
    host.wc.send('update', 'appSound', { enabled, version })
    a.send('soundActive', enabled)
    console.log('App sound', audioPhase)
    samples = pulses = 0
    min = Infinity
    max = -Infinity
  }
  // The last marker can arrive after the final one-second stats sample.
  function checkPlayback() {
    if (samples < (measureAv ? 65 : 4) || max - min <= 3 || testingInput) return
    if (switchTest) {
      if (audioPhase === 'silent') {
        stage = 'starting app sound on the existing video'
        audioPhase = 'on'
        return switchSound(true, 1)
      }
      if (audioPhase === 'on' && pulses >= 2) {
        stage = 'checking for silence while video continues'
        audioPhase = 'off'
        return switchSound(false, 2)
      }
      if (audioPhase === 'off') {
        if (stableSamples < 3) return
        stage = 'restarting app sound'
        audioPhase = 'restart'
        return switchSound(true, 3)
      }
    }
    const required = measureAv ? 50 : speakerTest ? 10 : 5
    if (avTest && !videoOnly && pulses < required) {
      stage = 'matching audio and video markers (' + pulses + '/' + required + ')'
      return
    }
    if (!presented) return finish(1, 'Missing first displayed frame notification')
    if (speakerTest)
      return audible
        ? finish(0, 'Verified moving video, ten matched tones and audible viewer output')
        : finish(1, 'Matched tones but Chromium never reported audible viewer output')
    if (switchTest)
      return finish(0, 'Verified silent start, audio on, off and restart with moving video')
    if (checkResume && resume === 'playing') {
      stage = 'waiting for video to pause'
      resume = 'paused'
      pause(true)
      return
    }
    if (checkResume) {
      if (resume !== 'resumed') return
      return finish(0, 'Verified video suspension, fresh-frame recovery and resumed movement')
    }
    if (checkParking && helper) {
      if (placement === 'initial') {
        placement = 'moving'
        stage = 'moving the fixture aside'
        helper.stdin.write(
          'target ' + fixture.getMediaSourceId().split(':')[1] + ' 0 0 0 0\npark\n',
        )
      } else if (placement === 'recovered') {
        placement = 'returning'
        helper.stdin.write('unpark\n')
      } else if (placement === 'parked') {
        placement = 'returning'
        stage = 'checking restoration'
        if (!mac) checkMinimize()
        else {
          stage = 'clicking a parked Chromium surface'
          fixtureContents.send('update', 'test-surface')
          client.w.focus()
          setTimeout(() => {
            if (!client.w.isFocused() || fixture.isFocused()) return finish(1, 'Viewer lost focus')
            helper.stdin.write('down 0.5 0.5 0\nup 0.5 0.5 0\n')
          }, 150)
        }
      }
      return
    }
    if (!helper) return finish(0, 'Verified movement of the decoded test pattern')
    console.log('Verified movement of the decoded test pattern')
    testingInput = true
    stage = 'verifying native input'
    helper.stdin.write('target ' + fixture.getMediaSourceId().split(':')[1] + ' 0 0 0 0\n')
    fixture.show()
    fixture.focus()
    const width = fixture.getBounds().width
    fixture.once('resize', () => {
      if (fixture.getBounds().width >= width) return finish(1, 'Fixture did not shrink')
      console.log('Verified native fixture resize over TLS')
      if (mac && frame && screen.getAllDisplays().length === 1) {
        // Reproduce a shared original with the test field beyond the left display edge.
        const { x } = screen.getPrimaryDisplay().bounds
        const box = fixture.getBounds()
        fixture.setPosition(x - Math.floor(box.width / 2), box.y)
        if (fixture.getBounds().x >= x - box.width / 3) return finish(1, 'Fixture did not clip')
        console.log('Testing a click in the clipped half of the Mac fixture')
      }
      if (frame) client.w.focus()
      setTimeout(() => fixture.webContents.send('update', 'test-input'), 150)
    })
    setTimeout(() => b.send('resize', [width - 70, 530]), 150)
  }
  ipcMain.on('send', ({ sender }, op, data) => {
    if (finished) return
    if (sender === fixtureContents) {
      if (op === 'surface' && checkParking && mac && helper) {
        const content = fixture.getContentBounds()
        if (
          placement !== 'returning' ||
          ++clicks !== 1 ||
          Math.abs(data.x + content.x - original.x - original.width / 2) > 2 ||
          Math.abs(data.y + content.y - original.y - original.height / 2) > 2
        )
          return finish(1, 'Unexpected or duplicate click')
        setTimeout(() => {
          if (!restoredForClick || !fixture.isFocused()) return finish(1, 'Did not restore focus')
          stage = 'checking automatic placement after a native click'
          helper.stdin.write('maintain\n')
        }, 950)
        return
      }
      if (!testingInput || !helper) return
      if (op === 'field') {
        // In frame mode the viewer covers the fixture. Only the primary click can raise it.
        if (frame && (!client.w.isFocused() || fixture.isFocused()))
          return finish(1, 'Could not put the test viewer in front')
        b.send('input', { ...data, type: 'down', button: 0 })
        setTimeout(() => b.send('input', { ...data, type: 'up', button: 0 }), 200)
      }
      if (op === 'clicked') {
        for (const down of [true, false]) b.send('input', { type: 'key', code: 'KeyX', down })
      }
      if (op === 'typed') {
        helper.stdin.end('reset\n')
        finish(0, 'Fixture confirmed a native click and keystroke received over TLS')
      }
      return
    }
    const local = sender === host.wc ? host : client
    if (checkResume && op === 'interrupted' && sender === client.wc) {
      if (data === true && resume === 'paused') suspended = true
      else if (data === false && resume === 'restoring') resume = 'resumed'
      else return finish(1, 'Unexpected viewer input state during pause')
    }
    if (op === 'presented' && sender === client.wc) presented = true
    if (
      switchTest &&
      op === 'tone' &&
      sender === client.wc &&
      audioPhase === 'off' &&
      stableSamples >= 1
    )
      return finish(1, 'Received a tone after app sound stopped')
    if (avTest && sender === client.wc && op === 'offset') {
      logMarker(++pulses, data)
      return checkPlayback()
    }
    if (op === 'ready') {
      if (local.sender) stage = 'gathering sender candidates'
      local.start()
      if (local === client) local.wc.send('update', 'verifyPattern')
    }
    if (op === 'signal') {
      if (!usesMediaPort(data.sdp, local.port))
        return finish(1, 'No usable candidate on expected UDP port ' + local.port)
      console.log('Verified UDP port', local.port)
      stage = local.sender ? 'gathering viewer candidates' : 'waiting for decoded movement'
      const ip = Object.values(networkInterfaces())
        .flat()
        .find((n) => n && !n.internal && n.family === 'IPv4')?.address
      if (ip) data.sdp = directSDP(data.sdp, ip)
      if (checkParking) (local === host ? client : host).signal(data)
      else (local === host ? a : b).send('signal', data)
    }
    if (op === 'audioUnavailable' && switchTest) return finish(1, 'Audio switch failed')
    if (op === 'stop') finish(1, data || 'Stopped')
    if (op === 'metrics') {
      console.log(
        JSON.stringify({
          sender: local.sender,
          ...(checkParking ? { placement } : {}),
          ...(measureAv && !local.sender ? resources() : {}),
          ...data,
        }),
      )
      if (videoOnly && data.audioPackets !== undefined) return finish(1, 'Unexpected audio track')
      if (switchTest && local === client) {
        const packets = data.audioPackets ?? 0
        if (audioPhase === 'silent' && packets) return finish(1, 'Audio sent before opt-in')
        if (audioPhase === 'off') stableSamples = packets > previousPackets ? stableSamples + 1 : 0
        previousPackets = packets
      }
      if (placement === 'moving' || placement === 'returning') return
      if (checkResume && local === client && resume === 'paused') {
        stableSamples = data.frames === pausedFrames ? stableSamples + 1 : 0
        pausedFrames = data.frames
        if (!suspended || stableSamples < 5) return
        stage = 'waiting for fresh pictures after a five-second pause'
        resume = 'restoring'
        samples = 0
        min = Infinity
        max = -Infinity
        pause(false)
        return
      }
      if (checkResume && resume === 'restoring') return
      if (local === client && data.frames > 10 && data.pattern >= 0) {
        min = Math.min(min, data.pattern)
        max = Math.max(max, data.pattern)
        samples++
        checkPlayback()
      }
    }
  })
}
