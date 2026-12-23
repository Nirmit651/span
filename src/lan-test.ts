// A disposable, pinned connection. No desktop input helper, clipboard or saved pairing.
import { app, ipcMain } from 'electron'
import { createInterface } from 'node:readline'
import { Link, identity, interfaces } from './link.ts'
import { directSDP } from './input.ts'
import { mac, mediaPanel, panel, permissions, sources } from './media.ts'

export async function lanTest() {
  const option = (name: string) =>
    process.argv.find((x) => x.startsWith('--' + name + '='))?.slice(name.length + 3)
  const address = option('connect')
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
    requested = false,
    verified = false,
    remoteVerified = false
  let passed = false
  let discovery = false,
    ack = false
  function complete() {
    if (!verified || !remoteVerified || ack) return
    ack = true
    link.send('finished')
  }
  const start = () => {
    if (started || !ownReady || !otherReady || !fixture) return
    started = true
    fixture.focus()
    console.log('Both fixtures ready')
    tx!.start()
  }
  async function prepare() {
    fixture = panel('fixture', { width: 800, height: 540, show: true })
    await new Promise<void>((resolve) =>
      fixture!.webContents.once('did-finish-load', () => resolve()),
    )
    const id = fixture.getMediaSourceId().split(':')[1]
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
    setTimeout(() => finish(1, 'Test timed out waiting for media or fixture response'), 60000)
    prepare().catch((e) => finish(1, 'Fixture setup failed: ' + e.name))
  }
  link.onData = ({ op, data }) => {
    if (op === 'ready') {
      otherReady = true
      start()
    }
    if (op === 'signal' && typeof data?.sdp === 'string' && data.sdp.length < 100000) {
      const desc = { type: data.type, sdp: directSDP(data.sdp, link.peer!.ip) }
      if (desc.type === 'offer') rx?.signal(desc)
      if (desc.type === 'answer') tx?.signal(desc)
    }
    if (op === 'exercise' && fixture && !remoteVerified) {
      // The remote peer can only ask for a fixed self-test on our own disposable page.
      fixture.focus()
      fixture.webContents.send('update', 'test-input')
    }
    if (op === 'verified' && requested) {
      verified = true
      console.log('Remote test field confirmed click and X')
      complete()
    }
    if (op === 'finished' && verified && remoteVerified) {
      passed = true
      setTimeout(
        () => finish(0, 'PASS: both directions decoded movement and verified fixture interaction'),
        400,
      )
    }
  }
  ipcMain.on('send', ({ sender }, op, data) => {
    if (ended || passed) return
    if (sender === fixture?.webContents) {
      if (op === 'field') {
        const { width, height } = fixture.getContentBounds()
        const x = Math.round(width * data.x),
          y = Math.round(height * data.y)
        for (const type of ['mouseDown', 'mouseUp'] as const)
          sender.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
      }
      if (op === 'clicked') sender.sendInputEvent({ type: 'char', keyCode: 'x' })
      if (op === 'typed') {
        remoteVerified = true
        link.send('verified')
        complete()
      }
      return
    }
    if (!tx || !rx || (sender !== tx.wc && sender !== rx.wc)) return
    if (op === 'ready') {
      if (sender === rx.wc) {
        rx.start()
        rx.wc.send('update', 'verifyPattern')
      } else {
        ownReady = true
        link.send('ready')
        start()
      }
    }
    if (op === 'signal') link.send('signal', data)
    if (op === 'stop') finish(1, data || 'Test cancelled')
    if (op === 'metrics' && sender === rx.wc) {
      console.log(JSON.stringify(data))
      if (data.frames > 10 && data.pattern >= 0) {
        min = Math.min(min, data.pattern)
        max = Math.max(max, data.pattern)
        if (++samples >= 6 && max - min > 3 && !requested) {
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
      if (!paired && !link.peer) link.connect({ ip: address, id: pin, mac: !mac })
    }
    dial()
    setInterval(dial, 4500)
  } else console.log('Listening. Enter the public fingerprint printed on the other machine.')
}
