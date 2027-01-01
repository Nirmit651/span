// A disposable, pinned connection. No clipboard or saved pairing.
import { app, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { nativePath } from './native-path.ts'
import { createInterface } from 'node:readline'
import { Link, identity, interfaces } from './link.ts'
import { command, directSDP } from './input.ts'
import {
  avTest,
  videoOnly,
  logMarker,
  mac,
  mediaPanel,
  panel,
  permissions,
  resources,
  sources,
} from './media.ts'

export async function lanTest(connected?: (link: Link) => Promise<void>) {
  const option = (name: string) =>
    process.argv.find((x) => x.startsWith('--' + name + '='))?.slice(name.length + 3)
  const mode = videoOnly ? 'video' : avTest ? 'av' : 'input'
  const address = option('connect')
  const measure = process.argv.includes('--measure')
  const nativeInput = process.argv.includes('--check-input')
  if (avTest && (nativeInput || process.argv.includes('--frame-test')))
    throw Error('Synthetic timing test does not use capture or input')
  let helper: ReturnType<typeof spawn> | undefined
  const pin = option('pin')?.toUpperCase()
  const validPin = (s: string) => /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(s)
  if (address ? !pin || !validPin(pin) || !interfaces().some((n) => n.has(address)) : pin)
    throw Error('Use --connect=PRIVATE_IP and --pin=LISTENER_FINGERPRINT together')
  const link = new Link(await identity())
  let ended = false,
    paired = false
  const finish = (status: number, message: string) => {
    if (ended) return
    ended = true
    helper?.stdin?.end('reset\n')
    console.log(message)
    ipcMain.removeAllListeners('send')
    link.close()
    app.exit(status)
  }
  const deadline = setTimeout(() => finish(1, 'No verified connection before timeout'), 300000)
  link.onError = console.error
  let authorized = pin
  if (pin) link.trusted = pin
  else {
    const rl = createInterface({ input: process.stdin })
    rl.on('line', (s) => {
      const id = s.trim().toUpperCase()
      if (!validPin(id) || id === link.id)
        return console.error('Enter the entire public fingerprint of your test peer.')
      authorized = id
      console.log('Public fingerprint accepted for this test only')
      const tryReverse = () => {
        const peer = link.peers.get(id)
        if (!paired && !link.peer && peer) {
          console.log('Trying a connection to the verified peer beacon')
          link.connect(peer)
        }
      }
      tryReverse()
      setInterval(tryReverse, 5500)
      rl.close()
      link.onState()
    })
  }
  let started = false,
    ownReady = false,
    otherReady = false
  let tx: ReturnType<typeof mediaPanel> | undefined, rx: ReturnType<typeof mediaPanel> | undefined
  let fixture: ReturnType<typeof panel> | undefined
  let min = 100,
    max = -1,
    samples = 0,
    pulses = 0,
    requested = false,
    verified = false,
    remoteVerified = false
  let passed = false,
    observed = false,
    exercised = false,
    peerFinished = false
  let discovery = false,
    ack = false
  let previousFrames = 0,
    slowSeconds = 0
  function complete() {
    if (passed) return
    if (avTest) {
      if (
        (!videoOnly && pulses < (measure ? 50 : 8)) ||
        samples < (measure ? 65 : 6) ||
        max - min <= 3
      )
        return
    } else if (!verified || !remoteVerified || !observed) return
    if (!ack) {
      ack = true
      link.send('finished')
    }
    if (peerFinished) {
      passed = true
      setTimeout(
        () =>
          finish(
            0,
            videoOnly
              ? 'PASS: both receivers decoded video without audio'
              : avTest
                ? 'PASS: both receivers detected moving video and corresponding audio markers'
                : 'PASS: both directions decoded motion and the visible result of fixture input',
          ),
        500,
      )
    }
  }
  const start = () => {
    if (started || !ownReady || !otherReady) return
    started = true
    fixture?.focus()
    console.log('Both fixtures ready')
    tx!.start()
  }
  async function prepare() {
    if (avTest) {
      tx = mediaPanel(undefined, false, true)
      rx = mediaPanel()
      // Exercise the multi-window playback policy with measurable, matched flashes and tones.
      if (process.argv.includes('--paired-sync')) {
        tx.setFrameRate(30)
        rx.setFrameRate(30)
      }
      for (const w of [tx.w, rx.w]) w.on('closed', () => finish(1, 'Test window closed'))
      return
    }
    fixture = panel('fixture', {
      width: measure ? 960 : 800,
      height: 540,
      frame: !measure,
      show: true,
    })
    await new Promise<void>((resolve) =>
      fixture!.webContents.once('did-finish-load', () => resolve()),
    )
    const id = fixture.getMediaSourceId().split(':')[1]
    if (nativeInput) {
      if (!/^[1-9]\d*$/.test(id)) return finish(1, 'Invalid test window ID')
      helper = spawn(nativePath(mac ? 'input' : 'input.exe'))
      helper.on('error', () => finish(1, 'Input helper unavailable'))
      helper.on('exit', () => finish(1, 'Input helper exited'))
      helper.stdin!.on('error', () => finish(1, 'Input pipe failed'))
      createInterface({ input: helper.stdout! }).on('line', (line) => {
        if (/^(blocked(?: click| key)?|permission|releasefailed)$/.test(line))
          finish(1, 'Native fixture input denied: ' + line)
      })
      helper.stdin!.write('target ' + id + ' 0 0 0 0\n')
    }
    const useFrame = (mac && !permissions()) || process.argv.includes('--frame-test')
    const source = useFrame
      ? fixture.webContents.mainFrame
      : (await sources()).find((s) => s.id.split(':')[1] === id)
    if (!source) return finish(1, 'No native test window available')
    console.log('Test capture:', useFrame ? 'own application frame' : 'native fixture window')
    tx = mediaPanel(source)
    rx = mediaPanel()
    for (const w of [fixture, tx.w, rx.w]) w.on('closed', () => finish(1, 'Test window closed'))
  }
  link.onState = () => {
    if (ended || passed) return
    if (
      !discovery &&
      [...link.peers.values()].some((p) => p.id === (authorized ?? link.peer?.id))
    ) {
      discovery = true
      console.log('Verified peer beacon observed')
    }
    if (paired && !link.online) return finish(1, 'Connection lost')
    if (!link.online) {
      if (authorized && link.peer && link.code && !link.accepted) {
        if (link.peer.id !== authorized) return link.disconnect()
        link.confirm(link.code)
      }
      return
    }
    if (paired) return
    paired = true
    clearTimeout(deadline)
    console.log('TLS connected and fingerprint verified')
    if (connected) {
      connected(link).then(
        () => finish(0, 'Paired background test passed'),
        (e) => finish(1, String(e)),
      )
      return
    }
    setTimeout(
      () => finish(1, 'Test timed out waiting for media or fixture response'),
      measure ? 120000 : 60000,
    )
    prepare().catch((e) => finish(1, 'Fixture setup failed: ' + e.name))
  }
  link.onData = ({ op, data }) => {
    if (op === 'ready') {
      if (data !== mode) return finish(1, 'Both machines must select the same test')
      otherReady = true
      start()
    }
    if (op === 'signal' && typeof data?.sdp === 'string' && data.sdp.length < 100000) {
      const desc = { type: data.type, sdp: directSDP(data.sdp, link.peer!.ip) }
      if (desc.type === 'offer') rx?.signal(desc)
      if (desc.type === 'answer') tx?.signal(desc)
    }
    if (op === 'exercise' && fixture && !exercised) {
      exercised = true
      // The remote peer can only ask for a fixed self-test on our own disposable page.
      if (nativeInput) fixture.moveTop()
      fixture.focus()
      const exercise = () => {
        if (!ended && fixture && !fixture.isDestroyed())
          fixture.webContents.send('update', 'test-input')
      }
      if (nativeInput) setTimeout(exercise, 150)
      else exercise()
    }
    if (op === 'verified' && requested) {
      verified = true
      console.log('Remote test field confirmed click and X')
      complete()
    }
    if (op === 'finished') {
      peerFinished = true
      complete()
    }
  }
  ipcMain.on('send', ({ sender }, op, data) => {
    if (ended || passed) return
    if (sender === fixture?.webContents) {
      if (!exercised || remoteVerified) return
      if (op === 'typed') {
        remoteVerified = true
        console.log(
          'Fixture confirmed click and X via',
          helper ? 'native helper' : 'application events',
        )
        link.send('verified')
        complete()
      } else if (helper) {
        if (!fixture.isFocused()) return finish(1, 'Fixture lost focus before native input')
        if (op === 'field') {
          // An obscured hover must be rejected. Only a primary press can activate the fixture.
          for (const type of ['down', 'up'] as const) {
            const cmd = command({ type, x: data.x, y: data.y, button: 0 }, !mac, mac)
            if (!cmd) return finish(1, 'Invalid test point')
            helper.stdin!.write(cmd + '\n')
          }
        }
        if (op === 'clicked') {
          for (const down of [true, false])
            helper.stdin!.write(command({ type: 'key', code: 'KeyX', down }, !mac, mac) + '\n')
        }
      } else if (op === 'field') {
        const { width, height } = fixture.getContentBounds()
        const x = Math.round(width * data.x),
          y = Math.round(height * data.y)
        for (const type of ['mouseDown', 'mouseUp'] as const)
          sender.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
      } else if (op === 'clicked') sender.sendInputEvent({ type: 'char', keyCode: 'x' })
      return
    }
    if (!tx || !rx || (sender !== tx.wc && sender !== rx.wc)) return
    if (op === 'ready') {
      if (sender === rx.wc) {
        rx.start()
        rx.wc.send('update', 'verifyPattern')
      } else {
        ownReady = true
        link.send('ready', mode)
        start()
      }
    }
    if (op === 'signal') link.send('signal', data)
    if (op === 'startupFrame' && sender === rx.wc && avTest && measure)
      console.log('Frame timing', JSON.stringify(data))
    if (op === 'stop') finish(1, data || 'Test cancelled')
    if (op === 'metrics' && videoOnly && data.audioPackets !== undefined)
      return finish(1, 'Unexpected audio track')
    if (op === 'metrics' && avTest && sender === tx.wc)
      console.log('Synthetic sender generated / encoded', data.generated, data.frames)
    if (op === 'offset' && sender === rx.wc && avTest) {
      logMarker(++pulses, data)
      complete()
    }
    if (op === 'metrics' && sender === rx.wc) {
      console.log(JSON.stringify({ ...data, ...resources() }))
      if (avTest && measure) {
        slowSeconds = samples >= 5 && data.frames - previousFrames < 24 ? slowSeconds + 1 : 0
        previousFrames = data.frames
        if (slowSeconds >= 5)
          return finish(
            1,
            'Synthetic receiver stalled below 24 frames for five consecutive samples',
          )
      }
      if (requested && data.response && !observed) {
        observed = true
        console.log('Decoded the remote fixture response')
        complete()
      }
      if (data.frames > 10 && data.pattern >= 0) {
        min = Math.min(min, data.pattern)
        max = Math.max(max, data.pattern)
        samples++
        if (avTest) return complete()
        if (samples >= (measure ? 65 : 6) && max - min > 3 && !requested) {
          requested = true
          console.log('Verified movement in peer video')
          link.send('exercise')
        }
      }
    }
  })
  await link.start()
  console.log('Public test fingerprint', link.id)
  if (address && pin) {
    const dial = () => {
      if (!paired && !link.peer) link.pair({ ip: address, id: pin, mac: !mac })
    }
    dial()
    setInterval(dial, 4500)
  } else console.log('Listening. Enter the public fingerprint printed on the other machine.')
}
