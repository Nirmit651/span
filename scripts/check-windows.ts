// App-owned WebFrames by default. --windows-playback captures only our disposable fixture.
import { checkTabUI } from './check-tab-ui.ts'
import { checkPlayback } from './check-playback.ts'
import { windowsTestBrowser } from './playback-browser.ts'
import assert from 'node:assert/strict'
import { app, BrowserWindow, ipcMain, powerMonitor, screen, shell } from 'electron'
import { join } from 'node:path'
import {
  mkdtempSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  realpathSync,
  readFileSync,
  readdirSync,
} from 'node:fs'
import { FileQueue } from '../src/files.ts'
import { claimInstance, watchExplorer, explorerShortcut } from '../src/shortcut.ts'
import { networkInterfaces } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { Control } from '../src/edge.ts'
import { LoadGuard } from '../src/capacity.ts'
import { TAB_PACKET_LIMIT } from '../src/playout.ts'
import { browserPath, tabBridge } from '../src/tab-audio.ts'
import { identity, Link, PORT } from '../src/link.ts'
import { lanTest } from '../src/lan-test.ts'
import { capturePolicy, mac, panel, resources, sources } from '../src/media.ts'
import {
  availableSession,
  routeWindow,
  revokeSharing,
  windowSession,
  balanceVideo,
} from '../src/window-session.ts'

const duplex = process.argv.includes('--duplex')
const tabStream = process.argv.includes('--tab-stream')
const tabSpeaker = process.argv.includes('--tab-speaker')
if (tabSpeaker)
  assert.ok(
    tabStream &&
      duplex &&
      process.argv.includes('--in-process') &&
      !process.argv.includes('--paired-load'),
  )
const loadRecovery = duplex && process.argv.includes('--load-recovery')
const longSoak = process.argv.includes('--long-soak')
const soak = duplex || longSoak || process.argv.includes('--soak')
const soakSeconds = longSoak ? 900 : tabStream && !process.argv.includes('--soak') ? 60 : 300
const pairedLoad = process.argv.includes('--paired-load')
const checkDrops = process.argv.includes('--edge-files')
// The fixture uses its own single-instance lock, separate from a running Span.
if (process.platform === 'win32') {
  const profile = join(__dirname, 'sendto-test-profile')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  if (!claimInstance()) app.exit(0)
}
async function checkShortcut() {
  const dir = mkdtempSync(join(app.getPath('temp'), 'span-sendto-'))
  try {
    const link = join(dir, 'Send with Span.lnk'),
      disabled = join(dir, 'disabled')
    const make = (name: string) => {
      mkdirSync(join(dir, name))
      const exe = join(dir, name, 'Span.exe')
      writeFileSync(exe, '')
      return exe
    }
    const old = make('old'),
      current = make('current')
    assert.ok(explorerShortcut(link, old, disabled)())
    const setup = explorerShortcut(link, current, disabled)
    assert.ok(setup())
    assert.equal(
      realpathSync.native(shell.readShortcutLink(link).target).toLowerCase(),
      realpathSync.native(current).toLowerCase(),
    )
    assert.equal(setup(false), false)
    assert.equal(setup(), false)
    assert.ok(!existsSync(link))
    assert.ok(setup(true))
    assert.ok(shell.writeShortcutLink(link, 'replace', { target: old, args: '--other' }))
    assert.throws(() => setup(), /conflict/)
    assert.throws(() => setup(false), /conflict/)
    assert.equal(shell.readShortcutLink(link).args, '--other')
    console.log('Verified Send To setup, upgrade, opt-out and conflict handling')
    const selection = [join(dir, 'Span shortcut test.txt'), join(dir, '猫.png')]
    for (const path of selection) writeFileSync(path, 'test')
    let delivered: string[] = []
    watchExplorer((paths) => {
      delivered = paths
    })
    assert.ok(
      shell.writeShortcutLink(link, 'replace', {
        target: process.execPath,
        args:
          '"' +
          __filename +
          '" --send-with-span -- ' +
          selection.map((path) => '"' + path + '"').join(' '),
      }),
    )
    assert.equal(await shell.openPath(link), '')
    await until('Explorer secondary instance', () => delivered.length > 0)
    assert.deepEqual(delivered, selection)
    console.log('Verified a Windows shortcut delivered both files to the running instance')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
function fail(reason: unknown) {
  console.error(reason)
  app.exit(1)
}
// No renderer receives a start command in this check. Exercise only the grants.
async function checkGrants(link: Link) {
  const desktop = new Control(link)
  const control = new Control(link, desktop, 0)
  const desktopWrites: string[] = []
  desktop.write = (line) => {
    desktopWrites.push(line)
  }
  desktop.available = desktop.allow = true
  const writes: string[] = []
  control.start = () => {}
  control.write = (command) => {
    writes.push(command)
  }
  control.available = true
  let destination: Electron.Point | { display: number } | undefined
  let prompts = 0
  let warnings: string[] | undefined
  let resolve: (allow: boolean) => void = () => {}
  const host = {
    desktop,
    state() {},
    warning: (message: string) => (warnings ? warnings.push(message) : fail(message)),
    clearInputWarning() {},
    shortcut: () => true,
    canUsePlayback: () => true,
    parkingPoint: () => destination,
    begin: () => 1,
    end() {},
    requestSound: () => {
      prompts++
      return new Promise<'application' | 'local'>((done) => {
        resolve = (allow) => done(allow ? 'application' : 'local')
      })
    },
  }
  const s = windowSession(0, control, host)
  const receiving = windowSession(1, new Control(link, desktop, 1), host)
  desktop.changed = () => {
    s.desktopChanged()
    receiving.desktopChanged()
  }
  const source = { name: 'Disposable', id: 'window:123:0' } as Electron.DesktopCapturerSource
  s.share(source, {})
  const token = s.token
  control.parked = true
  s.receive('showOriginal', { token })
  assert.ok(!writes.includes('unpark'))
  s.settings('input', true)
  const simultaneous = [s, receiving]
  const incoming = 'd'.repeat(36)
  const offer = {
    token: incoming,
    slot: 0,
    value: { type: 'offer', sdp: 'a=candidate:1 1 udp 1 127.0.0.1 ' + (PORT + 1) + ' typ host' },
  }
  routeWindow(simultaneous, link, 'signal', offer, 2)
  assert.equal(receiving.token, incoming)
  assert.equal(receiving.video?.port, PORT + 2)
  assert.equal(s.token, token)
  desktop.receive('enter', { x: 0, y: 0.5 })
  assert.ok(desktop.receiving && desktopWrites.some((line) => line.startsWith('target 0 ')))
  assert.equal(writes.at(-1), 'reset')
  const press = { token, value: { type: 'down', x: 0.4, y: 0.6, button: 0 } }
  s.receive('input', press)
  assert.ok(!writes.some((line) => line.startsWith('down ') || line.startsWith('target 0 ')))
  desktop.receive('leave', undefined)
  assert.equal(s.token, token)
  assert.equal(receiving.token, incoming)
  s.receive('input', press)
  assert.equal(writes.at(-1), 'down 0.4 0.6 0')
  const dragged = {
    point: { x: 100, y: 100 },
    origin: { x: 20, y: 90 },
    title: true,
    down: true,
    id: receiving.viewerId + 1,
    scale: 1,
    width: 400,
    height: 300,
  }
  desktop.drag.sample(dragged, desktop.monitor.bounds, desktop.side)
  receiving.finish(false)
  assert.throws(() => fixtureContents(receiving), /fixture 1 closed/)
  assert.equal(desktop.drag.windowId, dragged.id)
  desktop.drag.cancel()
  console.log(
    'Verified simultaneous slot-zero offers and isolated desktop control during streaming',
  )
  s.receive('showOriginal', { token })
  assert.ok(writes.includes('unpark'))
  s.receive('requestSound', { token })
  assert.equal(prompts, 0)
  s.receive('presented', { token })
  s.receive('requestSound', { token })
  s.receive('requestSound', { token })
  assert.equal(prompts, 1)
  assert.equal(s.snapshot().soundEnabled, false)
  desktop.drag.sample({ ...dragged, id: 123 }, desktop.monitor.bounds, desktop.side)
  s.finish(false)
  assert.equal(desktop.drag.windowId, undefined)
  s.share(source, {})
  s.receive('presented', { token: s.token })
  resolve(true)
  await wait(10)
  assert.equal(s.snapshot().soundEnabled, false)
  s.receive('requestSound', { token: s.token })
  resolve(true)
  await wait(10)
  assert.equal(s.snapshot().soundEnabled, true)
  s.receive('returnSound', { token })
  assert.equal(s.snapshot().soundEnabled, true)
  s.receive('returnSound', { token: s.token })
  assert.ok(s.video && !s.snapshot().soundEnabled)
  const requests = prompts
  s.receive('requestSound', { token: s.token })
  assert.equal(prompts, requests + 1)
  resolve(true)
  await wait(10)
  assert.equal(s.snapshot().soundEnabled, true)
  s.settings('appSound', false)
  s.settings('moveAppSound', true)
  assert.ok(s.snapshot().soundEnabled && s.snapshot().moveApp)
  s.receive('returnSound', { token: s.token })
  assert.ok(!s.snapshot().moveApp && !s.snapshot().soundEnabled)
  s.settings('tabSound', true)
  assert.equal(s.snapshot().soundEnabled, false)
  if (browserPath('chrome')) {
    control.browserOwner(124, 'chrome')
    assert.equal(s.snapshot().canMoveSound, false)
    control.browserOwner(123, 'chrome')
    assert.equal(s.snapshot().canMoveSound, true)
    s.settings('tabSound', true)
    assert.equal(s.snapshot().tabSound, true)
    s.receive('returnSound', { token })
    assert.equal(s.snapshot().tabSound, true)
    s.receive('returnSound', { token: s.token })
    assert.equal(s.snapshot().soundEnabled, false)
    assert.equal(s.snapshot().tabSound, false)
    const before = prompts
    s.receive('requestSound', { token: s.token })
    s.receive('requestSound', { token: s.token })
    assert.equal(s.snapshot().tabSound, true)
    assert.equal(prompts, before)
  }
  s.finish(false)
  assert.equal(s.snapshot().canMoveSound, false)
  {
    let starts = 0
    control.playback.start = () => {
      starts++
    }
    const drop = { id: 123, origin: { x: 50, y: 60 }, along: 0.5 }
    writes.length = 0
    s.share(source, {}, drop, 'playback')
    assert.equal(starts, 1)
    assert.ok(writes.includes('restore 50 60'))
    for (let i = 0; i < 2; i++) s.receive('presented', { token: s.token })
    assert.equal(starts, 1)
    assert.ok(!writes.includes('park'))
    s.finish(false)
    s.share(source, {}, drop, 'aside')
    s.receive('presented', { token: s.token })
    assert.ok(writes.includes('park'))
    s.finish(false)
    s.share(source, {}, drop, 'visible')
    s.receive('presented', { token: s.token })
    assert.equal(writes.filter((w) => w === 'park').length, 1)
    assert.equal(starts, 1)
    control.sourceStatus(1, 'hidden')
    assert.ok(s.video && s.snapshot().sourceHidden)
    const previousPrompts = prompts
    s.receive('requestSound', { token: s.token })
    assert.equal(prompts, previousPrompts)
    control.sourceStatus(2, 'closed')
    assert.ok(s.video)
    control.sourceStatus(1, 'visible')
    assert.ok(s.video && !s.snapshot().sourceHidden)
    s.receive('requestSound', { token: s.token })
    assert.equal(prompts, previousPrompts + 1)
    resolve(false)
    await wait(10)
    s.finish(false)
    if (mac) {
      destination = { display: 7 }
      writes.length = 0
      s.share(source, {}, undefined, 'aside')
      assert.ok(!writes.some((line) => line.startsWith('displaypark ')))
      for (let i = 0; i < 2; i++) s.receive('presented', { token: s.token })
      assert.deepEqual(
        writes.filter((line) => line.startsWith('displaypark ')),
        ['displaypark 0 7'],
      )
      s.restore()
      assert.equal(writes.at(-1), 'unpark')
      s.finish(false)
      destination = undefined
    }
    for (const resize of [false, true]) {
      writes.length = 0
      s.share(source, { resize }, undefined, 'aside')
      s.receive('presented', { token: s.token })
      assert.equal(writes.includes('park'), !mac && !resize)
      const wc = s.video!.wc
      const refreshes: (number | false)[] = []
      wc.send = (_channel, op, value) => {
        if (op === 'refreshCapture') refreshes.push(value)
      }
      s.ipc(wc, 'captureEnded', undefined)
      assert.equal(writes.at(-1), 'source 1')
      control.sourceStatus(1, 'hidden')
      assert.ok(s.video && s.snapshot().sourceHidden)
      s.receive('pause', { token: s.token, value: true })
      control.sourceStatus(1, 'visible')
      assert.deepEqual(refreshes, [false])
      s.receive('pause', { token: s.token, value: false })
      control.sourceStatus(1, 'visible')
      assert.ok(s.video && !s.snapshot().sourceHidden)
      const attempt = refreshes[1]
      assert.ok(typeof attempt === 'number')
      s.ipc(wc, 'refreshFailed', attempt)
      control.sourceStatus(2, 'visible')
      assert.equal(refreshes.length, 2)
      control.sourceStatus(1, 'visible')
      s.ipc(wc, 'refreshFailed', attempt)
      control.sourceStatus(1, 'visible')
      assert.deepEqual(refreshes, [false, attempt, attempt + 1])
      control.sourceStatus(1, 'hidden')
      s.ipc(wc, 'refreshFailed', attempt + 1)
      assert.equal(refreshes.at(-1), false)
      s.finish(false)
    }
    warnings = []
    s.share(source, {})
    const original = s.video!.wc
    let request: number | undefined
    original.send = (_channel, op, value) => {
      if (op === 'refreshCapture' && value) request = value
    }
    control.sourceStatus(1, 'hidden')
    control.sourceStatus(1, 'visible')
    assert.ok(request)
    for (let n = 0; n < 3; n++) {
      s.ipc(original, 'refreshFailed', request)
      control.sourceStatus(1, 'visible')
    }
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /could not refresh/)
    s.ipc(original, 'captureEnded', undefined)
    control.sourceStatus(1, 'visible')
    assert.equal(s.token, '')
    assert.equal(warnings.at(-1), 'Capture ended')
    warnings = undefined
    if (!mac) {
      writes.length = 0
      control.parked = false
      s.share(source, { input: true }, undefined, 'aside')
      s.receive('presented', { token: s.token })
      control.parked = true
      s.receive('showOriginal', { token: s.token })
      assert.equal(writes.at(-1), 'unpark')
      control.parked = false
      writes.length = 0
      control.sourceStatus(1, 'hidden')
      control.sourceStatus(2, 'minimized')
      assert.ok(!writes.includes('park'), 'Never re-show a cloaked or stale source')
      control.sourceStatus(1, 'minimized')
      control.sourceStatus(1, 'minimized')
      assert.equal(writes.filter((w) => w === 'park').length, 1)
      control.sourceStatus(1, 'visible')
      s.finish(false)
      writes.length = 0
      s.share(source, {}, undefined, 'playback')
      assert.equal(starts, 2)
      control.playback.unavailable()
      assert.equal(writes.at(-1), 'park')
      // The virtual move and the corner fallback both failed.
      control.sourceStatus(1, 'hidden')
      control.sourceStatus(2, 'minimized')
      assert.equal(starts, 2)
      control.sourceStatus(1, 'minimized')
      control.sourceStatus(1, 'minimized')
      assert.equal(starts, 3)
      assert.equal(writes.filter((w) => w === 'rememberzoom').length, 1)
      control.sourceStatus(1, 'visible')
      s.restore()
      control.sourceStatus(1, 'minimized')
      assert.equal(starts, 3)
      s.finish(false)
      s.share(source, { resize: true }, undefined, 'playback')
      control.sourceStatus(1, 'minimized')
      assert.equal(starts, 3)
      s.finish(false)
      destination = { x: -960, y: 540 }
      writes.length = 0
      s.share(source, {}, undefined, 'aside')
      assert.ok(!writes.some((line) => line.startsWith('displaypark')))
      s.receive('presented', { token: s.token })
      assert.equal(writes.at(-1), 'displaypark 0 -960 540')
      s.finish(false)
      destination = undefined
      writes.length = 0
      s.share(source, {}, undefined, 'aside')
      control.sourceStatus(1, 'hidden')
      assert.ok(writes.includes('park'))
      control.sourceStatus(1, 'visible')
      s.receive('presented', { token: s.token })
      assert.equal(writes.filter((w) => w === 'park').length, 1)
      s.finish(false)
    }
  }
  console.log('Verified restore permission and per-window audio consent expiry')
  if (process.argv.includes('--lock-test')) {
    const files = new FileQueue(() => assert.fail('Unexpected file message'))
    files.saveDrops(app.getPath('temp'))
    desktop.allow = desktop.shareDrag = desktop.directDrag = desktop.fileDrag = true
    s.share(source, { input: true, resize: true })
    const old = s.token
    const before = prompts
    s.receive('presented', { token: old })
    s.receive('requestSound', { token: old })
    assert.equal(prompts, before + 1)
    assert.ok(s.snapshot().input && s.snapshot().resize && link.online)
    desktop.receive('enter', { x: 0, y: 0.5 })
    assert.ok(desktop.receiving)
    link.onState = () => {
      if (!link.online) revokeSharing(desktop, simultaneous, files)
    }
    link.lock()
    assert.ok(link.pausedByLock && !link.online && !link.enabled)
    assert.ok(
      !desktop.receiving &&
        !desktop.allow &&
        !desktop.shareDrag &&
        !desktop.directDrag &&
        !desktop.fileDrag,
    )
    assert.equal(desktopWrites.at(-1), 'reset')
    assert.ok(!files.savingDrops && !s.video && !s.snapshot().input && !s.snapshot().resize)
    link.onState = () => {}
    link.unlock()
    const count = writes.length
    resolve(true)
    await wait(20)
    s.receive('input', { ...press, token: old })
    assert.ok(!s.snapshot().soundEnabled && !desktop.allow && !files.savingDrops)
    assert.equal(writes.length, count)
    console.log(
      'Verified lock revokes window, input, drag, sound and file grants without reviving stale input',
    )
  }
}
function peer(link: Link, warning: (reason: string) => void = fail, load = new LoadGuard()) {
  let generation = 0
  let peerBusy = false
  const desktop = new Control(link)
  const host = {
    desktop,
    load: () => load,
    state() {
      balanceVideo(sessions, peerBusy || load.busy)
    },
    warning,
    clearInputWarning() {},
    shortcut: () =>
      process.argv.includes('--playback-display') || process.argv.includes('--windows-playback'),
    canUsePlayback: () => process.argv.includes('--playback-display'),
    requestSound: async () => 'local' as const,
    begin: () => ++generation,
    end() {
      host.state()
    },
  }
  const sessions = Array.from({ length: link.windowLimit }, (_, i) =>
    windowSession(i, i ? new Control(link, desktop, i) : desktop, host),
  )
  link.onData = ({ op, data }) => {
    if (op === 'windowBusy') {
      peerBusy = data === true
      return host.state()
    }
    routeWindow(sessions, link, op, data)
  }
  if (duplex || pairedLoad)
    setInterval(() => {
      if (
        link.online &&
        load.sample(undefined, mac ? powerMonitor.getCurrentThermalState() : 'unknown')
      ) {
        link.send('windowBusy', load.busy)
        host.state()
      }
    }, 1500).unref()
  ipcMain.on('send', ({ sender }, op, data) => {
    for (const s of sessions) s.ipc(sender, op, data)
  })
  return sessions
}
function fixtureContents({ video, slot }: ReturnType<typeof windowSession>) {
  assert.ok(video && !video.wc.isDestroyed(), 'Media fixture ' + slot + ' closed during the test')
  return video.wc
}
// Inject different periodic waveforms into the five real tab worklets. The
// muted receivers measure each output, including independent silence.
function testTones(senders: ReturnType<typeof peer>) {
  const silence = new Uint8Array(3840)
  const inputs = senders.map((sender) => {
    const { slot } = sender
    const samples = new Int16Array(1920)
    for (let n = 0; n < 960; n++)
      samples[n * 2] = samples[n * 2 + 1] = Math.round(
        7500 * Math.sin((2 * Math.PI * (8 + slot) * n) / 960),
      )
    return {
      wc: fixtureContents(sender),
      bytes: new Uint8Array(samples.buffer),
      version: 0,
      enabled: false,
    }
  })
  function toggle(i: number, enabled: boolean) {
    const input = inputs[i]
    input.enabled = enabled
    // Keep the output under analysis attached during the ten-second silent interval.
    if (tabStream && input.version) return
    const move = tabStream && senders[i].slot % 2 === 1
    input.wc.send('update', 'appSound', {
      version: ++input.version,
      enabled,
      tab: !move,
      move,
      testRtp: !tabStream,
    })
  }
  inputs.forEach((_, i) => toggle(i, true))
  const started = performance.now()
  let previous = started
  const timing = { sent: 0, skipped: 0, maxGapMs: 0, elapsedMs: 0 }
  let timer: NodeJS.Timeout
  function feed() {
    const now = performance.now()
    timing.maxGapMs = Math.max(timing.maxGapMs, Math.round(now - previous))
    timing.elapsedMs = Math.round(now - started)
    previous = now
    // A real capture clock continues while a JS timer is late. Deliver the
    // completed blocks in order, respecting the tab bridge's packet cap.
    const blocks = Math.floor((now - started) / 20) + 1
    const due = blocks - timing.sent - timing.skipped
    timing.skipped += Math.max(0, due - TAB_PACKET_LIMIT)
    for (let n = 0; n < Math.min(TAB_PACKET_LIMIT, due); n++) {
      timing.sent++
      for (const { wc, bytes, version, enabled } of inputs)
        if ((tabStream || enabled) && !wc.isDestroyed())
          wc.send('update', 'pcm', {
            version,
            bytes: enabled ? bytes : silence,
            queuedAt: Date.now(),
          })
    }
    const next = started + blocks * 20
    timer = setTimeout(feed, Math.max(0, next - performance.now()))
  }
  feed()
  return { toggle, timing, stop: () => clearTimeout(timer) }
}
async function checkLoad(
  senders: ReturnType<typeof peer>,
  viewers: ReturnType<typeof peer>,
  remote?: { link: Link; tones?: ReturnType<typeof testTones>; sampled: boolean },
) {
  const speaker = tabSpeaker && viewers.find((s) => s.slot === 0)
  if (speaker) {
    speaker.receive('soundActive', { token: speaker.token, value: false, tab: true })
    await fixtureContents(speaker).executeJavaScript(
      "document.querySelector('video').volume=.25;document.querySelector('video').muted=false",
    )
  }
  // Exercise both tab and moved app sound with the same per-window test signals.
  for (const s of viewers) {
    const move = tabStream && s.slot % 2 === 1
    s.receive('soundActive', {
      token: s.token,
      value: true,
      tab: !move,
      canReturn: move,
      pcm: tabStream ? 1 : undefined,
    })
  }
  const read = () => viewers.map((v) => v.metrics as Record<string, number>)
  const local = remote ? undefined : testTones(senders)
  if (tabStream) await until('tab receiver ready', () => read().every((m) => m.tabPackets > 0))
  // Measure the player's default output before adding any analyser or clicking Unmute.
  if (speaker) {
    const wc = fixtureContents(speaker)
    let heard = 0
    for (let i = 0; i < 20; i++) {
      await wait(100)
      if (wc.isCurrentlyAudible() && !wc.isAudioMuted()) heard++
    }
    console.log('Tab speaker audible checks', heard, 'of 20')
    await wc.executeJavaScript("document.querySelector('#sound').click()", true)
    assert.ok(heard >= 5, 'Viewer has samples but no audible output')
    await until('muted speaker', () => !wc.isCurrentlyAudible())
  }
  await Promise.all(
    viewers.map((viewer) =>
      fixtureContents(viewer).executeJavaScript(
        `(async()=>{
    const track=${tabStream} ? window.testTabTrack : document.querySelector('video').srcObject.getAudioTracks()[0]
    // A short click can fall between frequency probes. Check every sample on
    // the generated viewer track, without opening any input or output device.
    if (${tabStream}) {
      const reader=new MediaStreamTrackProcessor({track,maxBufferSize:32}).readable.getReader()
      const wave=window.tabWave={samples:0,jumps:0,gaps:0}
      let previous=0,zero=0
      const scan=async()=>{
        for (;;) {
          const {value,done}=await reader.read()
          if (done) return
          const data=new Float32Array(value.numberOfFrames)
          value.copyTo(data,{format:'f32-planar',planeIndex:0})
          value.close()
          for(const s of data){
            if (!wave.samples && Math.abs(s)<.03) continue
            if(!wave.samples) wave.firstLevel=Math.abs(s)
            else if(Math.abs(s-previous)>.11) {
              wave.firstJumpAt ??= wave.samples
              wave.jumps++
            }
            wave.samples++
            previous=s
            zero=Math.abs(s)<.001?zero+1:0
            if(zero===48) wave.gaps++
          }
        }
      }
      scan().catch(()=>wave.error=true)
    }
    const context=new AudioContext({sinkId:{type:'none'},sampleRate:48000})
    await context.resume()
    const analyser=context.createAnalyser()
    analyser.fftSize=8192
    analyser.smoothingTimeConstant=0
    context.createMediaStreamSource(new MediaStream([track])).connect(analyser)
    analyser.connect(context.destination)
    const data=new Float32Array(analyser.frequencyBinCount)
    window.toneHz=()=>{
      analyser.getFloatFrequencyData(data)
      const max=Math.max(...data)
      return max > -36 ? Math.round(data.indexOf(max)*context.sampleRate/analyser.fftSize) : 0
    }
  })()`,
        true,
      ),
    ),
  )
  const tones = () =>
    Promise.all(
      viewers.map(
        (viewer) => fixtureContents(viewer).executeJavaScript('toneHz()') as Promise<number>,
      ),
    )
  const packets = (m: Record<string, number>) => (tabStream ? m.tabPackets : m.audioPackets)
  try {
    await until('all audio streams', () => read().every((m) => packets(m) > 60)).catch((e) => {
      console.error(
        'Audio startup',
        senders.map((s) => s.metrics),
        read(),
      )
      throw e
    })
    const first = read()
    console.log(
      'Startup',
      JSON.stringify(
        first.map(({ firstFrameMs, longestGapMs, callbackGapMs, frozenMs, dropped }) => ({
          firstFrameMs,
          longestGapMs,
          callbackGapMs,
          frozenMs,
          dropped,
        })),
      ),
    )
    let last = first
    let reduced = false,
      recovered = false
    const start = performance.now()
    for (let i = 1; i <= soakSeconds / 5; i++) {
      if ((i === 3 || i === 5) && viewers.some((s) => s.slot === 2)) {
        if (remote) assert.ok(remote.link.send('testTone', i === 5))
        else local!.toggle(2, i === 5)
      }
      // A single 43 ms FFT can mistake a playout timing adjustment for a
      // different channel. Keep every outlier and verify each five-second block.
      const probes: number[][] = []
      for (let tick = 1; tick <= 5; tick++) {
        await wait(Math.max(0, start + ((i - 1) * 5 + tick) * 1000 - performance.now()))
        probes.push(await tones())
      }
      const now = read()
      if (loadRecovery) {
        const rates = senders.map((s) => s.metrics as Record<string, number>)
        if (
          rates.every(
            (m) => m.encoderLimit === 15 && m.captureWidth === 1920 && m.captureFps === 30,
          )
        )
          reduced = true
        if (reduced && rates.every((m) => m.encoderLimit === 24)) recovered = true
      }
      const audio = viewers.map((_, j) => probes.map((p) => p[j]).sort((a, b) => a - b)[2])
      const outliers = viewers.map(({ slot }, j) => {
        const expected = slot === 2 && (i === 3 || i === 4) ? 0 : 400 + slot * 50
        return probes.map((p) => p[j]).filter((hz) => Math.abs(hz - expected) >= 15)
      })
      const thermal = mac ? powerMonitor.getCurrentThermalState() : 'unknown'
      console.log(
        JSON.stringify({
          seconds: i * 5,
          ...resources(),
          timing: remote?.tones?.timing,
          streams: remote?.tones && senders.map((s) => s.metrics),
          thermal,
          frames: now.map((m, j) => m.frames - last[j].frames),
          presented: now.map((m, j) => m.presented - last[j].presented),
          longestGapMs: now.map((m) => m.longestGapMs),
          callbackGapMs: now.map((m) => m.callbackGapMs),
          decodeMs: now.map((m) => m.decodeMs),
          decoder: now.map((m) => m.engine),
          bufferMs: now.map((m) => m.videoBufferMs),
          audioBufferMs: now.map((m) => m.audioBufferMs),
          playoutTargetMs: now.map((m) => m.playoutTargetMs),
          requestedVideoMs: now.map((m) => m.requestedVideoMs),
          requestedAudioMs: now.map((m) => m.requestedAudioMs),
          jitterMs: now.map((m) => m.videoJitterMs),
          videoLost: now.map((m) => m.videoLost),
          frozenMs: now.map((m) => m.frozenMs),
          latency: now.map((m) => m.captureToDisplay),
          size: now.map((m) => m.size),
          audio,
          outliers,
          drops: now.map((m) => m.dropped),
          freezes: now.map((m) => m.freezes),
          lost: now.map((m) => m.audioLost),
          concealed: now.map((m) => m.audioConcealments),
          tabPackets: tabStream ? now.map((m) => m.tabPackets) : undefined,
          drains: tabStream
            ? now.map((m) => m.audioDrains)
            : senders.map((s) => (s.metrics as Record<string, number>).audioDrains),
        }),
      )
      assert.notEqual(thermal, 'critical')
      for (const [j, m] of now.entries()) {
        assert.ok(
          m.frames > last[j].frames &&
            m.presented > last[j].presented &&
            packets(m) > packets(last[j]),
          'Stream stalled ' + j,
        )
        assert.ok(outliers[j].length < 2, 'Wrong audio ' + j)
        if (tabStream) {
          assert.equal(m.audioDrains, 0, 'Tab audio drained ' + j)
          assert.equal(m.audioLost, 0, 'Missing tab audio packets ' + j)
        }
      }
      last = now
    }
    if (remote) remote.sampled = true
    if (tabStream) {
      for (const viewer of viewers) {
        const wave = await fixtureContents(viewer).executeJavaScript('window.tabWave')
        console.log('Tab waveform', viewer.slot, JSON.stringify(wave))
        assert.ok(!wave.error && wave.samples >= 48000 * (soakSeconds - 1))
        assert.equal(wave.jumps, 0, 'Tab audio discontinuity ' + viewer.slot)
        assert.equal(wave.gaps, viewer.slot === 2 ? 1 : 0, 'Unexpected silence ' + viewer.slot)
      }
    }
    if (loadRecovery)
      assert.ok(recovered, 'Expected unchanged HD capture and encoder recovery from 15 to 24 fps')
    // Decoding can continue through repeated visible freezes. Check actual
    // presentation and account for startup separately from the steady run.
    for (const [j, m] of last.entries()) {
      const startup = first[j]
      assert.ok(
        startup.firstFrameMs > 0 && startup.firstFrameMs < 5000,
        'Stream ' + j + ' first picture after ' + startup.firstFrameMs + ' ms',
      )
      assert.ok(
        startup.frozenMs < 1000,
        'Stream ' + j + ' frozen for ' + startup.frozenMs + ' ms during startup',
      )
      assert.ok(
        m.longestGapMs < 1000,
        'Stream ' + j + ' presentation paused for ' + m.longestGapMs + ' ms',
      )
      const frozen = m.frozenMs - first[j].frozenMs
      assert.ok(
        frozen >= 0 && frozen <= 3000,
        'Stream ' + j + ' frozen for ' + frozen + ' ms in ' + soakSeconds + ' seconds',
      )
    }
  } finally {
    local?.stop()
  }
}
// Use only test-generated files and a private stand-in for Downloads.
async function checkEdgeFiles(link: Link) {
  const root = realpathSync(mkdtempSync(join(app.getPath('temp'), 'span-edge-')))
  const downloads = join(root, 'Downloads')
  const folder = join(root, 'folder')
  const file = join(root, 'same.bin')
  const other = join(folder, 'same.bin')
  const queue = new FileQueue((op, data) => link.send(op, data))
  const route = link.onData
  let ready = false
  link.onData = (packet) => {
    if (packet.op === 'testDropReady') ready = true
    else if (packet.op === 'file') queue.receive(packet.data)
    else route(packet)
  }
  try {
    mkdirSync(downloads)
    mkdirSync(folder)
    writeFileSync(file, Buffer.alloc(150000, link.mac ? 1 : 2))
    writeFileSync(other, Buffer.alloc(170000, link.mac ? 3 : 4))
    queue.offer([file], true)
    const offer = () => queue.state().find((r) => r.mode === 'offer')
    await until('edge file awaiting consent', () => !!offer())
    queue.cancel([offer()!.offerNumber])
    assert.deepEqual(readdirSync(downloads), [])
    queue.saveDrops(downloads)
    assert.ok(link.send('testDropReady'))
    await until('peer enabled test drops', () => ready)
    queue.offer([file, folder, other], true)
    await until('three complete edge drops', () => {
      const rows = queue.state()
      return rows.length === 3 && rows.every((r) => r.saved)
    })
    const paths = queue.paths(queue.state().map((r) => r.offerNumber))!
    assert.equal(new Set(paths).size, 3)
    assert.equal(readdirSync(downloads).length, 3)
    queue.reset()
    assert.equal(queue.savingDrops, false)
    assert.deepEqual(readFileSync(paths[0]), Buffer.alloc(150000, link.mac ? 2 : 1))
    const expected = Buffer.alloc(170000, link.mac ? 4 : 3)
    assert.deepEqual(readFileSync(join(paths[1], 'same.bin')), expected)
    assert.deepEqual(readFileSync(paths[2]), expected)
    console.log('Verified cancellation, duplicate file names, nested bytes and consent reset')
  } finally {
    link.onData = route
    queue.reset()
    rmSync(root, { recursive: true, force: true })
  }
}
// Use the ordinary test fingerprint exchange and reserved test ports.
async function checkPairedLoad(link: Link) {
  assert.equal(link.windowLimit, 5, 'Both machines need capacity for five streams')
  assert.equal(link.peer?.mac, !link.mac)
  const load = new LoadGuard()
  const sessions = peer(link, fail, load)
  const split = duplex ? 3 : 5
  const senders = link.mac ? sessions.slice(split) : sessions.slice(0, split)
  const viewers = sessions.filter((s) => !senders.includes(s))
  const route = link.onData
  let end = false
  let peerFailed = false
  let tones: ReturnType<typeof testTones> | undefined
  link.onData = (p) => {
    if (p.op === 'testTone' && !link.mac && typeof p.data === 'boolean')
      return tones?.toggle(2, p.data)
    if (p.op === 'testEnd') {
      peerFailed = p.data === true
      end = true
      return
    }
    if (p.op === 'signal' && p.data?.value?.type === 'offer') {
      assert.ok(
        viewers.some((s) => s.slot === (p.data.slot ?? 0)),
        'Use matching load options',
      )
      const ids = Array.from(
        String(p.data.value.sdp).matchAll(/^a=msid:([^\s]+)/gm),
        (match) => match[1],
      )
      assert.equal(new Set(ids).size, 2, 'App sound and picture need independent stream IDs')
    }
    route(p)
  }
  if (checkDrops) await checkEdgeFiles(link)
  for (const s of senders) {
    // Ordinary hidden WebFrames avoid an offscreen bitmap readback of every
    // full HD paint in the main process while it also services audio IPC.
    const w = new BrowserWindow({
      show: false,
      focusable: false,
      width: 960,
      height: 540,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        sandbox: true,
        backgroundThrottling: false,
      },
    })
    await w.loadFile(join(__dirname, 'fixture.html'))
    s.share(w.webContents.mainFrame, {})
    await until('sender ' + s.slot, () => Number((s.metrics as any).frames) > 5)
  }
  if (senders.length) tones = testTones(senders)
  try {
    for (const s of viewers) {
      await until('receiver ' + s.slot, () => Number((s.metrics as any).frames) > 5)
      fixtureContents(s).send('update', 'verifyPattern')
    }
    const positions = viewers.map(() => new Set<number>())
    await until('moving patterns', () =>
      viewers.every((s, i) => {
        const x = (s.metrics as { pattern?: number }).pattern
        if (x !== undefined && x >= 0) positions[i].add(x)
        return positions[i].size > 1
      }),
    )
    if (loadRecovery && link.mac) {
      // Trigger the real two-peer cooldown once. Leave the measured frames untouched.
      setTimeout(() => {
        console.log('Simulating receiver load for one cooldown')
        load.observe(
          { frames: 0, freezes: 0, frozenMs: 0 },
          { frames: 20, freezes: 2, frozenMs: 400 },
        )
      }, 30000).unref()
    }
    // A final assertion must not disconnect the other receiver during its last sample.
    const trial = { link, tones, sampled: false }
    let failure: unknown
    if (viewers.length) {
      try {
        await checkLoad(senders, viewers, trial)
      } catch (error) {
        if (!trial.sampled) throw error
        failure = error
      }
    }
    while (!viewers.length && !end) {
      await wait(5000)
      console.log(
        JSON.stringify({
          ...resources(),
          timing: tones!.timing,
          streams: sessions.map((s) => s.metrics),
        }),
      )
      assert.ok(sessions.every((s) => s.video?.sender))
    }
    assert.ok(link.send('testEnd', !!failure))
    await until('peer shutdown acknowledgement', () => end)
    link.onState = () => {}
    await wait(300)
    if (failure) throw failure
    assert.ok(!peerFailed, 'Peer reported a playback failure. Check its final measurements.')
  } finally {
    tones?.stop()
  }
}
async function until(label: string, ok: () => boolean | Promise<boolean>) {
  const start = Date.now()
  while (!(await ok())) {
    if (Date.now() - start > 18000) throw Error('Timed out: ' + label)
    await wait(60)
  }
}
// Exercise the renderer only. The session stays view-only, so no helper receives input.
async function checkViewerRelease(wc: Electron.WebContents) {
  const events: string[] = []
  const record = (e: Electron.IpcMainEvent, op: string, data: { type: string }) => {
    if (e.sender === wc && op === 'input') events.push(data.type)
  }
  ipcMain.on('send', record)
  try {
    wc.send('update', 'access', true)
    await wc.executeJavaScript(`(() => {
      const v = document.querySelector('video')
      const r = v.getBoundingClientRect()
      const fire = (type, buttons) => v.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, isPrimary: true, buttons, button: 0,
        clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
      }))
      v.setPointerCapture = () => {}
      v.hasPointerCapture = () => true
      try {
        fire('pointerdown', 1)
        fire('lostpointercapture', 0)
        fire('pointerdown', 1)
        fire('pointermove', 0)
        fire('pointerdown', 1)
        v.dispatchEvent(new WheelEvent('wheel', { buttons: 0 }))
        fire('pointerdown', 1)
        fire('pointerdown', 1)
        fire('pointerup', 0)
        fire('lostpointercapture', 0)
      } finally {
        delete v.setPointerCapture
        delete v.hasPointerCapture
      }
    })()`)
    await until('post-drag click', () => events.includes('up'))
    assert.equal(events.join(' '), 'down reset down reset move down reset down reset down up')
    console.log('Verified interrupted drags release before a new hover, scroll or click')
  } finally {
    wc.send('update', 'access', false)
    ipcMain.off('send', record)
  }
}
async function checkWindowsPlacement(
  [sender, second]: ReturnType<typeof peer>,
  [viewer, other]: ReturnType<typeof peer>,
  closing: () => void,
) {
  const virtual = process.argv.includes('--playback-display')
  const ids = screen.getAllDisplays().map((d) => d.id)
  const primary = screen.getPrimaryDisplay().id
  async function placement() {
    await until('opening viewer for placement', () => !!viewer.video)
    await until('automatic placement', () => sender.control.parked)
    // Windows can attach the display before the new viewer installs its
    // IPC listener. Wait for a real frame before enabling the motion probe.
    await until(
      'first decoded frames',
      () => Number((viewer.metrics as { frames?: number }).frames) >= 5,
    )
    if (!virtual) return
    await until('temporary display', () => screen.getAllDisplays().length === ids.length + 1)
    assert.ok(sender.control.onDisplay && sender.control.playback.phase === 'playing')
    assert.equal(screen.getPrimaryDisplay().id, primary)
    if (original) {
      const moved = original.getBounds()
      const output = screen.getDisplayMatching(moved)
      assert.ok(!ids.includes(output.id))
      const work = output.workArea
      assert.ok(moved.x >= work.x - 2 && moved.y >= work.y - 2)
      assert.ok(moved.x + moved.width <= work.x + work.width + 2, 'Player extends past right edge')
      assert.ok(
        moved.y + moved.height <= work.y + work.height + 2,
        'Player extends below work area',
      )
    }
  }
  async function release() {
    if (!virtual) return sender.settings('park', false)
    sender.restore()
    await until(
      'only original displays remain',
      () =>
        !sender.control.playback.phase &&
        screen.getAllDisplays().length === ids.length &&
        screen.getAllDisplays().every((d) => ids.includes(d.id)),
    )
    assert.equal(screen.getPrimaryDisplay().id, primary)
  }
  const area = screen
    .getAllDisplays()
    .sort((a, b) => b.bounds.x + b.bounds.width - a.bounds.x - a.bounds.width)[0].workArea
  // Keep normal Chromium occlusion handling enabled on the source.
  const name = process.argv.find((arg) => arg.startsWith('--browser='))?.slice(10)
  const short = virtual && process.argv.includes('--short-browser')
  const ready = process.argv.includes('--ready-display')
  if (ready) assert.ok(virtual && name, 'Use --ready-display with --playback-display and a browser')
  const display = sender.control.playback
  // Windows can enumerate an output before Electron delivers display-added.
  // Check the live layout on events and between them, including refresh rates.
  const layout = () =>
    screen
      .getAllDisplays()
      .map(({ id, bounds, scaleFactor, displayFrequency, rotation }) =>
        JSON.stringify([
          id,
          bounds,
          scaleFactor,
          displayFrequency,
          rotation,
          screen.getPrimaryDisplay().id === id,
        ]),
      )
      .sort()
  const baseline = layout()
  let samples = 0
  const layouts = new Set<string>()
  const sample = () => {
    layouts.add(JSON.stringify(layout()))
    samples++
  }
  let monitor: NodeJS.Timeout | undefined
  function stopMonitoring() {
    clearInterval(monitor)
    screen.off('display-added', sample)
    screen.off('display-removed', sample)
    screen.off('display-metrics-changed', sample)
  }
  // A tall player can enforce a minimum width larger than the proportional fit.
  const player = process.argv.includes('--tall-player')
  if (player)
    assert.ok(
      virtual && !name && area.width >= 1340 && area.height >= 1190,
      'Tall player needs a virtual display and a 1340 × 1190 work area',
    )
  const browser = name ? windowsTestBrowser(name, area, short) : undefined
  const original = browser
    ? undefined
    : new BrowserWindow({
        x: area.x + 18,
        y: area.y + 18,
        ...(player
          ? { width: 1280, height: 1160, minWidth: 1000, minHeight: 600 }
          : { width: 760, height: 500 }),
      })
  const cover = new BrowserWindow({
    ...area,
    frame: false,
    show: false,
    backgroundColor: '#143832',
  })
  const motion = async (stage: string) => {
    await wait(1000)
    const values = new Set<number>()
    try {
      await until(stage, () => {
        const position = (viewer.metrics as { pattern?: number }).pattern
        if (position !== undefined && position >= 0) values.add(position)
        return values.size >= 3 && Math.max(...values) - Math.min(...values) >= 8
      })
    } catch (error) {
      console.error(
        'Motion check',
        stage,
        [...values],
        viewer.metrics,
        original?.getBounds(),
        original?.isAlwaysOnTop(),
        !cover.isDestroyed() && cover.isFocused(),
        await original?.webContents.executeJavaScript('document.visibilityState'),
      )
      throw error
    }
    console.log('Decoded motion', stage, [...values])
  }
  try {
    if (original) {
      original.removeMenu()
      await original.loadFile(join(__dirname, 'fixture.html'))
      // Override the fixture's fixed stripe height so the middle scanline crosses it at any DPI.
      await original.webContents.insertCSS('body i {position:fixed;top:25%;height:50%;left:0;}')
      assert.ok(
        await original.webContents.executeJavaScript(`(() => {
          const stripe = document.querySelector('i').getBoundingClientRect()
          return stripe.top < innerHeight / 2 && stripe.bottom > innerHeight / 2
        })()`),
        'Motion stripe misses the center of the test window',
      )
      await wait(600)
    }
    const fixtureId = original?.getMediaSourceId().split(':')[1]
    let source
    // An occluded Chrome tab can defer playback until the helper exposes it.
    const deadline = Date.now() + (browser ? 30000 : 12000)
    while (!source && Date.now() < deadline) {
      await wait(200)
      source = (await sources()).find((s) =>
        browser
          ? s.name.startsWith(browser.title + ' Playing') ||
            s.name.startsWith(browser.title + ' Loading')
          : s.id.split(':')[1] === fixtureId,
      )
    }
    assert.ok(source, 'Disposable test window unavailable')
    const id = Number(source.id.split(':')[1])
    const home = browser && virtual ? await browser.size(id) : undefined
    sender.control.warn = console.warn
    sender.control.start()
    await until('helper ready', () => sender.control.available)
    if (ready) {
      display.prepare(screen.getAllDisplays(), sender.control.link.windowLimit)
      await until(
        'display prepared before sharing',
        () => display.standby === 'ready' && screen.getAllDisplays().length === ids.length + 1,
      )
      assert.equal(display.phase, undefined)
      assert.equal(screen.getPrimaryDisplay().id, primary)
      assert.ok(display.expected(screen.getAllDisplays()))
      assert.deepEqual(
        layout().filter((entry) => baseline.includes(entry)),
        baseline,
      )
      sample()
      screen.on('display-added', sample)
      screen.on('display-removed', sample)
      screen.on('display-metrics-changed', sample)
      monitor = setInterval(sample, 40)
    }
    sender.share(
      source,
      { input: !!original },
      original ? { id, along: 0.5, origin: original.getBounds() } : undefined,
      virtual ? 'playback' : 'aside',
    )
    await placement()
    if (browser && home) {
      const moved = await browser.size(id)
      console.log('Browser size before and during playback', home, moved)
      if (short) {
        assert.ok((home.height * 96) / home.dpi < 480)
        assert.ok((moved.height * 96) / moved.dpi >= 480, 'Browser toolbar occupies the picture')
        assert.ok(Math.abs(moved.width / moved.height - 1024 / 720) < 0.02)
      } else {
        assert.ok(Math.abs(moved.width / moved.height - home.width / home.height) < 0.02)
      }
    }
    const initial = viewer.video
    initial!.wc.send('update', 'verifyPattern')
    await motion(browser ? name + ' after picker share' : 'after drop')
    if (browser)
      assert.ok(
        (await sources()).some(
          (s) => s.id === source.id && s.name.startsWith(browser.title + ' Playing'),
        ),
        'The selected browser tab did not start playback after placement',
      )
    const corner = original?.getBounds()
    cover.show()
    await until('other window focused', () => cover.isFocused())
    for (let round = 1; round <= 2; round++) {
      if (round === 2) {
        cover.setFullScreen(true)
        await until('full screen', () => cover.isFullScreen())
        // Electron's default floating level places the cover behind the Windows
        // taskbar, which can demote it when the shell hides for full screen.
        cover.setAlwaysOnTop(true, 'pop-up-menu')
        await until('topmost full screen', () => cover.isAlwaysOnTop() && cover.isFullScreen())
      }
      await motion(round === 1 ? 'behind foreground app' : 'behind topmost full screen')
      assert.ok(cover.isFocused(), 'Cover lost focus')
      if (round === 2) assert.ok(cover.isAlwaysOnTop() && cover.isFullScreen())
      if (original && corner)
        assert.ok(Math.abs(original.getBounds().x - corner.x) <= 1, 'Corner drifted')
      if (round === 2 && browser) {
        if (!virtual) {
          // The surface at the corner need not be the foreground window.
          const overlay = new BrowserWindow({
            x: area.x + area.width - 160,
            y: area.y + area.height - 100,
            width: 160,
            height: 100,
            frame: false,
            show: false,
            focusable: false,
            backgroundColor: '#143832',
          })
          try {
            overlay.setAlwaysOnTop(true, 'pop-up-menu')
            overlay.showInactive()
            await motion('behind a separate full-screen overlay')
            assert.ok(overlay.isVisible() && overlay.isAlwaysOnTop() && cover.isFocused())
          } finally {
            overlay.destroy()
          }
        }
        await Promise.all([
          browser.minimize(id, Number(cover.getNativeWindowHandle().readBigUInt64LE())),
          until('browser minimize', () => sender.snapshot().sourceHidden),
        ])
        await until('browser restored', () => !sender.snapshot().sourceHidden)
        await motion('browser after minimize under full screen')
        assert.equal(viewer.video, initial)
        assert.ok(cover.isAlwaysOnTop() && cover.isFullScreen())
        assert.ok(cover.isFocused(), 'Minimize recovery stole focus')
        // Open only the panel in the disposable profile. Never select a tab.
        const control = sender.control
        const previous = control.chooserResult
        let ready = false
        let panelTag = ''
        control.chooserResult = (visible) => (ready = visible)
        const close = tabBridge(
          __dirname,
          browser.openChooser,
          () => assert.fail('Unexpected tab audio'),
          () => assert.fail('Unexpected panel shutdown'),
          (tag) => {
            panelTag = tag
            control.showChooser(id, tag, () => !!panelTag)
          },
        )
        try {
          await until('automatic sound panel', () => ready)
          control.write('minimizeChooser ' + id + ' ' + panelTag)
          await wait(400)
          cover.focus()
          ready = false
          control.showChooser(id, panelTag, () => !!panelTag)
          await until('restored sound panel', () => ready)
          console.log('Verified Chrome tab sound panel above full screen and after minimizing')
        } finally {
          panelTag = ''
          control.chooserResult = previous
          close()
        }
      }
    }
    cover.destroy()
    if (!original) {
      if (browser && virtual) {
        const tag = browser.openSecond()
        let otherId = 0
        await until('second browser window', async () => {
          const window = (await sources()).find((s) => s.name.startsWith(tag + ' '))
          otherId = Number(window?.id.split(':')[1])
          return !!otherId && otherId !== id
        })
        await browser.checkSecond(id, otherId)
        await motion('new browser window returned to the physical desktop')
        assert.equal(viewer.video, initial)
        assert.equal(sender.control.playback.phase, 'playing')
      }
      viewer.finish()
      await until('browser returned', () => !sender.video && !sender.control.parked)
      if (ready && browser && home) {
        await until('display ready for another share', () => !display.phase)
        assert.equal(display.standby, 'ready')
        assert.deepEqual(await browser.size(id), home)
        assert.ok(display.expected(screen.getAllDisplays()))
        sender.share(source, {}, undefined, 'playback')
        await placement()
        viewer.video!.wc.send('update', 'verifyPattern')
        await motion('second share on the same display')
        viewer.finish()
        await until(
          'second browser return',
          () => !sender.video && !sender.control.parked && !display.phase,
        )
        assert.equal(display.standby, 'ready')
        assert.ok(display.expected(screen.getAllDisplays()))
        sample()
        stopMonitoring()
        console.log('Prepared display layout samples', samples, 'distinct layouts', [...layouts])
        assert.ok(samples > 50)
        assert.equal(layouts.size, 1)
        display.releaseStandby()
        await display.whenClosed()
      }
      if (virtual) await release()
      if (ready) {
        assert.deepEqual(layout(), baseline)
        console.log('Two Chrome shares and returns, no display changes between setup and shutdown')
      }
      if (browser && home) {
        const returned = await browser.size(id)
        console.log('Restored browser size', returned)
        assert.equal(returned.dpi, home.dpi)
        assert.ok(
          Math.abs(returned.width - home.width) <= 2 &&
            Math.abs(returned.height - home.height) <= 2,
        )
      }
      return
    }
    assert.equal(original.isAlwaysOnTop(), !virtual)
    // The helper can restore a parked window between two visibility polls.
    let minimized = false
    original.once('minimize', () => (minimized = true))
    original.minimize()
    await until('minimize noticed', () => minimized)
    await until('restored', () => !original.isMinimized() && !sender.snapshot().sourceHidden)
    await motion('after automatic restore')
    sender.receive('showOriginal', { token: sender.token })
    await until('Show original', () => !sender.control.parked && !sender.control.playback.phase)
    assert.ok(ids.includes(screen.getDisplayMatching(original.getBounds()).id))
    original.minimize()
    await until('minimized after Show original', () => sender.snapshot().sourceHidden)
    await placement()
    await until('picture resumed', () => !original.isMinimized() && !sender.snapshot().sourceHidden)
    await motion('after Show original and minimize')
    assert.equal(viewer.video, initial)
    await original.webContents.executeJavaScript(
      'document.onclick = () => window.clicked = true; void 0',
    )
    for (const type of ['down', 'up'])
      sender.receive('input', { token: sender.token, value: { type, button: 0, x: 0.5, y: 0.5 } })
    await until('control after minimize', () =>
      original.webContents.executeJavaScript('!!window.clicked'),
    )
    if (virtual) {
      const extra = new BrowserWindow({ x: area.x + 55, y: area.y + 55, width: 640, height: 400 })
      try {
        await extra.loadFile(join(__dirname, 'fixture.html'))
        const handle = extra.getMediaSourceId().split(':')[1]
        const candidate = (await sources()).find((s) => s.id.split(':')[1] === handle)
        assert.ok(candidate)
        second.share(candidate, {}, undefined, 'playback')
        await until(
          'second window on shared display',
          () =>
            second.control.playback.phase === 'playing' &&
            Number((other.metrics as { frames?: number }).frames) > 5,
        )
        assert.equal(screen.getAllDisplays().length, ids.length + 1)
        const display = screen.getDisplayMatching(original.getBounds()).id
        assert.ok(!ids.includes(display))
        assert.equal(screen.getDisplayMatching(extra.getBounds()).id, display)
        second.restore()
        await until(
          'second returned alone',
          () => !second.control.playback.phase && !second.control.parked,
        )
        assert.ok(ids.includes(screen.getDisplayMatching(extra.getBounds()).id))
        assert.equal(screen.getDisplayMatching(original.getBounds()).id, display)
        assert.equal(screen.getPrimaryDisplay().id, primary)
        await motion('after independent return')
      } finally {
        second.finish()
        extra.destroy()
      }
    }
    await release()
    await until('back in place', () => !sender.control.parked && !original.isAlwaysOnTop())
    original.minimize()
    await until('manual minimize', () => sender.snapshot().sourceHidden)
    await wait(5500)
    assert.ok(original.isMinimized() && viewer.video === initial)
    original.restore()
    await until('manual restore', () => !sender.snapshot().sourceHidden)
    await motion('after manual restore')
    assert.equal(viewer.video, initial)
    sender.finish()
    await until('first viewer returned', () => !viewer.video)
    const normal = original.getBounds()
    original.maximize()
    await until('maximized', () => original.isMaximized())
    sender.share(source, { input: true }, undefined, virtual ? 'playback' : 'aside')
    await placement()
    viewer.video!.wc.send('update', 'verifyPattern')
    await motion('after sharing a maximized window from the picker')
    if (virtual) {
      const current = viewer.video
      sender.receive('showOriginal', { token: sender.token })
      await until(
        'maximized on original display',
        () =>
          !sender.control.parked &&
          !display.phase &&
          original.isMaximized() &&
          ids.includes(screen.getDisplayMatching(original.getBounds()).id),
      )
      assert.deepEqual(original.getNormalBounds(), normal, 'Show original changed normal bounds')
      original.minimize()
      await until('minimized maximized window', () => sender.snapshot().sourceHidden)
      await placement()
      await motion('after minimizing a maximized original')
      assert.equal(viewer.video, current)
    }
    await release()
    await until('maximized again', () => !sender.control.parked && original.isMaximized())
    assert.ok(!original.isAlwaysOnTop())
    original.unmaximize()
    await until('normal again', () => !original.isMaximized())
    assert.deepEqual(original.getBounds(), normal)
    closing()
    original.destroy()
    await until('actual closure', () => !sender.video && !viewer.video)
  } finally {
    stopMonitoring()
    display.releaseStandby()
    sender.finish()
    sender.control.playback.stop()
    await sender.control.playback.whenClosed()
    sender.control.stop()
    if (!cover.isDestroyed()) cover.destroy()
    if (original && !original.isDestroyed()) original.destroy()
    await browser?.stop()
  }
}
// Returning the only window between checks must not end the test process.
app.on('window-all-closed', () => {})
if (mac && process.argv.includes('--playback-display')) app.setActivationPolicy('regular')
app
  .whenReady()
  .then(async () => {
    assert.ok(process.argv.includes('--background') && process.argv.includes('--av-test'))
    capturePolicy()
    if (pairedLoad || process.argv.includes('--paired-sync'))
      powerMonitor.once('suspend', () =>
        fail('Computer sleeping. Paired playback test interrupted.'),
      )
    if (process.argv.includes('--paired-sync')) {
      assert.ok(
        PORT === 47721 && process.argv.includes('--measure') && process.argv.includes('--pcm-test'),
      )
      return lanTest()
    }
    if (pairedLoad || duplex) {
      assert.ok(
        PORT === 47721 &&
          process.argv.includes('--video-only') &&
          !process.argv.includes('--listen-test') &&
          !process.argv.includes('--playback-display') &&
          !process.argv.includes('--windows-playback'),
      )
      if (pairedLoad) return lanTest(checkPairedLoad)
    }
    // Starting a second app from Explorer can change focus during the playback fixture.
    if (
      !soak &&
      process.platform === 'win32' &&
      !process.argv.includes('--windows-playback') &&
      !process.argv.includes('--lock-test')
    )
      await checkShortcut()
    if (process.argv.includes('--shortcut-only')) return app.exit(0)
    const count =
      process.argv.includes('--playback-display') && !process.argv.includes('--five') ? 2 : 5
    const a = new Link(await identity(), true, count),
      b = new Link(await identity(), true, count)
    if (duplex || checkDrops) b.mac = !a.mac
    a.onError = b.onError = fail
    if (
      (process.platform === 'win32' || process.argv.includes('--in-process')) &&
      !process.argv.includes('--tcp-test')
    ) {
      a.pairFixture(b)
      console.log('In-process TLS signaling')
    } else {
      const port = await b.start()
      await a.start()
      a.connect({ ip: '127.0.0.1', id: b.id, mac }, port)
    }
    await until('pairing codes', () => !!a.code && a.code === b.code)
    a.confirm(a.code)
    b.confirm(b.code)
    await until('TLS', () => a.online && b.online)
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((n) => n && !n.internal && n.family === 'IPv4')?.address
    assert.ok(ip)
    // ICE candidates can omit loopback. Both UDP endpoints use this host's own IP.
    a.peer!.ip = b.peer!.ip = ip
    if (checkDrops && !duplex) {
      // A second batch exercises immediate delivery on an already active connection.
      for (let round = 0; round < 2; round++)
        await Promise.all([checkEdgeFiles(a), checkEdgeFiles(b)])
      a.close()
      b.close()
      return app.exit(0)
    }
    if (duplex) {
      await Promise.all([checkPairedLoad(a), checkPairedLoad(b)])
      a.close()
      b.close()
      console.log('Five bidirectional loopback streams passed')
      return app.exit(0)
    }
    await checkGrants(a)
    if (process.argv.includes('--lock-test')) {
      a.close()
      b.close()
      return app.exit(0)
    }
    let closingOriginal = false
    const senders = peer(a, (message) => {
        if (
          closingOriginal &&
          (message.startsWith('Sharing stopped because the original closed') ||
            message === 'Capture ended')
        )
          return
        fail(message)
      }),
      viewers = peer(b)
    if (mac && process.argv.includes('--playback-display')) {
      await checkPlayback(
        senders[0],
        viewers[0],
        senders[1],
        viewers[1],
        senders.slice(2).map((sender) => ({ sender, viewer: viewers[sender.slot] })),
      )
      a.close()
      b.close()
      return app.exit(0)
    }
    if (!mac && process.argv.includes('--windows-playback')) {
      await checkWindowsPlacement(senders, viewers, () => {
        closingOriginal = true
      })
      a.close()
      b.close()
      return app.exit(0)
    }
    await checkTabUI()
    // Load fixtures before software encoding can starve new renderers on CI.
    const windows = Array.from({ length: count }, () =>
      panel('fixture', { width: 380, height: 300 }),
    )
    for (const [i, w] of windows.entries()) {
      // Leave CPU for starting new renderers alongside five software encoders and decoders.
      w.webContents.setFrameRate(12)
      await until('source loaded ' + i, () => !w.webContents.isLoading())
    }
    const start = (i: number) => senders[i].share(windows[i].webContents.mainFrame, {})
    start(0)
    start(1)
    const frames = (i: number) => Number((viewers[i].metrics as { frames?: number }).frames ?? 0)
    await until('two moving pictures', () => frames(0) > 8 && frames(1) > 8)
    assert.notEqual(viewers[0].token, viewers[1].token)
    for (const i of [0, 1]) {
      assert.equal(viewers[i].token, senders[i].token)
      assert.equal(viewers[i].video?.port, PORT + 2 + 2 * i)
      assert.equal(senders[i].snapshot().input, false)
    }
    console.log('Concurrent decoded frames', frames(0), frames(1))
    await checkViewerRelease(viewers[0].video!.wc)
    assert.equal(availableSession(senders, 2), undefined)
    for (const slot of [-1, 2.5, '2', 5, 100, null]) {
      routeWindow(viewers, b, 'signal', { token: 'b'.repeat(36), slot, value: { type: 'offer' } })
    }
    for (let i = 2; i < count; i++) {
      assert.equal(availableSession(senders), senders[i])
      start(i)
      await until('stream ' + i, () => frames(i) > 5).catch((error) => {
        console.error('Stream startup', i, {
          sending: !!senders[i].video,
          receiving: !!viewers[i].video,
          encoded: senders[i].metrics,
          decoded: viewers[i].metrics,
          otherFrames: viewers.map((_, index) => frames(index)),
        })
        throw error
      })
    }
    const baseline = viewers.map((_, i) => frames(i))
    await until('all moving', () => baseline.every((f, i) => frames(i) > f + 5))
    const limits = (i: number, fps: number, width: number) => {
      const m = senders[i].metrics as { encoderLimit?: number; captureWidth?: number }
      return m.encoderLimit === fps && m.captureWidth === width
    }
    await until('five live encoder and capture limits', () =>
      senders.every((_, i) => limits(i, 24, 1920)),
    )
    assert.equal(new Set(viewers.map((v) => v.token)).size, count)
    assert.equal(availableSession(senders), undefined)
    if (soak) await checkLoad(senders, viewers)
    const tokens = viewers.map((s) => s.token)
    const sixthToken = 'a'.repeat(36)
    const refused = new Set<string>()
    const forward = a.onData
    a.onData = (p) => {
      if (p.op === 'stop') refused.add(p.data?.token)
      forward(p)
    }
    try {
      const offer = { token: sixthToken, slot: count, value: { type: 'offer' } }
      a.send('signal', offer)
      await until('sixth offer refused', () => refused.has(sixthToken))
      assert.deepEqual(
        viewers.map((s) => s.token),
        tokens,
      )
      if (process.argv.includes('--crash-viewer')) viewers[2].video!.wc.forcefullyCrashRenderer()
      else viewers[2].finish()
      await until('middle slot returned', () => !senders[2].video)
      assert.equal(availableSession(senders, 2), undefined)
      assert.equal(availableSession(senders), senders[2])
      start(2)
      await until('middle slot reused', () => frames(2) > 5)
      assert.notEqual(viewers[2].token, tokens[2])
      b.send('stop', { token: tokens[2] })
      const later = viewers.map((_, i) => frames(i))
      await until('all moving after reuse', () => later.every((f, i) => frames(i) > f + 5))
      for (const i of [0, 1, 3, 4]) assert.equal(viewers[i].token, tokens[i])
      console.log('Verified rejection of a sixth offer and replacement of the third stream')
    } finally {
      a.onData = forward
    }
    for (const s of viewers.slice(2)) s.finish()
    await until('return extras', () => senders.slice(2).every((s) => !s.video))
    await until(
      'full frame rates and detail restored',
      () => limits(0, 60, 4096) && limits(1, 60, 4096),
    )
    console.log('Verified five concurrent streams and independent returns')
    const token = senders[0].token
    // Mock the Mac visibility signal. Count actual WebRTC track replacements
    // in the disposable sender, then require more decoded frames on the same viewer.
    if (mac) {
      const wc = senders[0].video!.wc
      await wc.executeJavaScript(`window.replacements=0
      const replace=RTCRtpSender.prototype.replaceTrack
      RTCRtpSender.prototype.replaceTrack=async function(next){
        await replace.call(this,next)
        if (next?.kind==='video')window.replacements++
      }
      true`)
      for (let i = 1; i <= 3; i++) {
        wc.send('update', 'refreshCapture', false)
        wc.send('update', 'refreshCapture', true)
        for (let j = 0; j < 75; j++) {
          if ((await wc.executeJavaScript('window.replacements')) === i) break
          await wait(50)
        }
        assert.equal(await wc.executeJavaScript('window.replacements'), i)
        const base = frames(0)
        await until('renewed frames', () => frames(0) > base + 8)
        console.log('Verified track refresh', i, frames(0), 'frames on same viewer')
        assert.equal(viewers[0].token, token)
      }
    }
    const before = frames(1)
    viewers[0].finish()
    await until('remaining viewer', () => !senders[0].video && frames(1) > before + 8)
    start(0)
    await until('restart', () => frames(0) > 8)
    assert.notEqual(token, senders[0].token)
    b.send('stop', { token })
    const next = frames(0)
    senders[1].finish()
    await until('stale stop ignored', () => !viewers[1].video && frames(0) > next + 8)
    // The second peer sends a real WebRTC stream while it is still receiving.
    assert.ok(a.peer?.duplex && b.peer?.duplex)
    const reverse = availableSession(viewers, 2)
    assert.equal(reverse, viewers[1])
    const beforeReverse = frames(0)
    reverse.share(windows[1].webContents.mainFrame, {})
    const reverseFrames = () => Number((senders[1].metrics as { frames?: number }).frames ?? 0)
    await until(
      'simultaneous decoding in both directions',
      () => reverseFrames() > 8 && frames(0) > beforeReverse + 8,
    )
    assert.equal(senders[1].token, reverse.token)
    assert.equal(senders[1].video?.sender, false)
    assert.equal(viewers[0].video?.sender, false)
    assert.equal(availableSession(viewers, 2), undefined)
    const last = reverseFrames()
    senders[0].finish()
    await until(
      'reverse continues independently',
      () => !viewers[0].video && reverseFrames() > last + 5,
    )
    senders[1].finish()
    await until('both returned', () => !reverse.video)
    console.log('Verified live video in both directions with independent returns')
    a.close()
    b.close()
    console.log('Verified independent return, slot reuse and rejection of a stale stop')
    app.exit(0)
  })
  .catch(fail)
// The paired marker test has separate connection and measurement deadlines.
if (!process.argv.includes('--paired-sync'))
  setTimeout(
    () => fail('Multi-window test timed out'),
    pairedLoad ? 370000 + soakSeconds * 1000 : soak ? 120000 + soakSeconds * 1000 : 90000,
  )
