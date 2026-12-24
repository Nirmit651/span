// An isolated source for testing a real peer's viewer. No native helper, clipboard or stored trust.
import { app, ipcMain } from 'electron'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { Link, PORT, identity } from '../src/link.ts'
import { command, directSDP, usesMediaPort } from '../src/input.ts'
import { capturePolicy, mac, mediaPanel, panel } from '../src/media.ts'

app
  .whenReady()
  .then(async () => {
    const ip = process.argv.at(-1)
    const portsOnly = process.argv.includes('--ports')
    if (!mac || !ip || !/^\d+(\.\d+){3}$/.test(ip))
      throw Error('Run on Mac with the Windows LAN address')
    capturePolicy()
    const link = new Link(await identity())
    const token = randomUUID()
    const fixture = panel('fixture', { width: 800, height: 540 })
    await new Promise<void>((resolve) =>
      fixture.webContents.once('did-finish-load', () => resolve()),
    )
    const tx = mediaPanel(fixture.webContents.mainFrame)
    let ready = false,
      connected = false,
      ended = false,
      invited = false,
      shown = false
    const start = () => {
      if (ready && connected) tx.start()
    }
    const end = (status: number) => {
      if (ended) return
      ended = true
      link.send('stop', { token })
      app.exit(status)
    }
    fixture.on('closed', () => end(1))
    setTimeout(() => end(1), 240000)
    ipcMain.on('send', ({ sender }, op, data) => {
      if (sender !== tx.wc) return
      if (op === 'ready') {
        ready = true
        start()
      }
      if (op === 'signal') {
        if (!usesMediaPort(data.sdp, PORT + 1)) return finishPortError()
        console.log('Verified sender UDP', PORT + 1)
        link.send('signal', { token, value: data })
      }
      if (op === 'stop') end(1)
    })
    function finishPortError() {
      console.error('Missing or unexpected UDP host port')
      end(1)
    }
    link.onError = (message) => {
      console.error(message)
      end(1)
    }
    link.onState = () => {
      if (connected && !link.online) return end(1)
      const peer = [...link.peers.values()].find((p) => !p.mac && p.ip === ip)
      if (!invited && peer && !link.peer) {
        invited = true
        link.pair(peer)
      }
      if (link.code && !shown && link.peer?.ip === ip) {
        shown = true
        console.log('Compare on Windows and type the matching three groups here:', link.code)
      }
      if (link.online && !connected) {
        connected = true
        console.log('Connected to Windows viewer')
        start()
      }
    }
    createInterface({ input: process.stdin }).on('line', (line) => {
      if (link.peer?.ip === ip && link.code && line.trim() === link.code) link.confirm(link.code)
    })
    // Recognize just the fixed exercise using the same translated commands as the Mac helper.
    const expected = [55, 0, 56, 1, 35, 0, 45, 21, 19] // Cmd+A, Shift+S, p, a, n, 4, 2
    const held = new Set<number>()
    let index = 0,
      answered = false,
      pressed = false,
      clicked = false
    link.onData = ({ op, data }) => {
      if (data?.token !== token) return
      const d = data.value
      if (
        op === 'signal' &&
        d?.type === 'answer' &&
        typeof d.sdp === 'string' &&
        d.sdp.length < 100000
      ) {
        if (answered || !usesMediaPort(d.sdp, PORT + 2)) return finishPortError()
        answered = true
        console.log('Verified viewer UDP', PORT + 2)
        tx.signal({ type: 'answer', sdp: directSDP(d.sdp, ip) })
        if (portsOnly) return
        link.send('access', { token, value: true })
        console.log('Click the picture, then press Ctrl+A and type Span42 with individual keys.')
      }
      if (op === 'stop') return end(1)
      if (portsOnly) {
        if (answered && op === 'presented') {
          console.log('PASS: Windows viewer acknowledged its first displayed frame. View only.')
          end(0)
        }
        return
      }
      if (op !== 'input') return
      const cmd = command(d, false, true)
      if (!cmd) return
      if (d.type === 'down' && d.button === 0) pressed = true
      if (d.type === 'up' && pressed && d.button === 0) {
        clicked = true
        pressed = false
        console.log('Click received')
      }
      if (d.type === 'reset') {
        held.clear()
        index = 0
        clicked = pressed = false
      }
      if (d.type !== 'key' || !clicked) return
      const key = Number(cmd.split(' ')[1])
      if (d.down) {
        const modifier = index === 1 ? 55 : index === 3 ? 56 : undefined
        if (
          key !== expected[index] ||
          (modifier === undefined ? held.size > 0 : !held.has(modifier))
        ) {
          console.error('Unexpected input at step', index + 1)
          return end(1)
        }
        index++
        held.add(key)
      } else held.delete(key)
      if (index === expected.length && !held.size) {
        console.log(
          'PASS: click, mapped shortcut and six keys received and released. No native input tested.',
        )
        end(0)
      }
    }
    await link.start()
    console.log('Waiting for the specified Windows peer')
  })
  .catch((e) => {
    console.error(e.message)
    app.exit(2)
  })
