import test from 'node:test'
import assert from 'node:assert/strict'
import { createConnection, createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  Frames,
  identity,
  Link,
  parseBeacon,
  shouldDial,
  invite,
  invitedPeer,
} from '../src/link.ts'
import {
  command,
  KeyState,
  keyboardCode,
  keyNumber,
  locate,
  viewerPointer,
  resizeCommand,
  canForwardInput,
  isEditShortcut,
} from '../src/input.ts'

test('viewer rejects letterbox presses and external drags but releases its own drag', () => {
  const box = { x: 0, y: 40, width: 800, height: 600 }
  const point = (type, y, captured = false, buttons = 1) =>
    viewerPointer(type, { clientX: 400, clientY: y, buttons }, captured, box, 1600, 800)
  assert.equal(point('down', 80), undefined)
  assert.equal(point('down', 600, true), undefined)
  assert.equal(point('move', 340), undefined)
  assert.equal(point('up', 340, false, 0), undefined)
  assert.deepEqual(point('down', 340), { x: 0.5, y: 0.5 })
  assert.deepEqual(point('move', 80, true), { x: 0.5, y: 0 })
  assert.deepEqual(point('up', 600, true, 0), { x: 0.5, y: 1 })
})

test('input stays local while viewing, on blur, and on the source', () => {
  const input = { type: 'key', code: 'KeyA', down: true }
  assert.equal(canForwardInput(false, false, true, input), false)
  assert.equal(canForwardInput(false, true, false, input), false)
  assert.equal(canForwardInput(true, true, true, input), false)
  assert.equal(canForwardInput(false, true, false, { type: 'reset' }), true)
  assert.equal(canForwardInput(false, true, true, input), true)
  assert.equal(isEditShortcut('KeyA', true), true)
  assert.equal(isEditShortcut('KeyQ', true), false)
  assert.equal(isEditShortcut('KeyZ', false), false)
})

test('modifier flags survive focus mid-chord and recover after missing releases', () => {
  const k = new KeyState()
  function events(code, flags = {}, type = 'keydown') {
    const result = []
    k.handle({ code, type, ...flags }, (a) => result.push(command(a, true, false)))
    return result
  }
  assert.deepEqual(events('KeyA', { metaKey: true }), [
    'key 17 1',
    'key 65 1',
    'key 65 0',
    'key 17 0',
  ])
  assert.deepEqual(events('KeyT', { shiftKey: true }), [
    'key 16 1',
    'key 84 1',
    'key 84 0',
    'key 16 0',
  ])
  assert.deepEqual(events('ShiftRight', { shiftKey: true }), ['key 16 1'])
  assert.deepEqual(events('KeyT', { shiftKey: true }), ['key 84 1'])
  assert.deepEqual(events('KeyT', { shiftKey: true }, 'keyup'), ['key 84 0'])
  assert.deepEqual(events('KeyX'), ['key 16 0', 'key 88 1'])
  assert.equal(k.held.size, 0)
})

test('logical Windows keys without scan codes reach the Mac as bounded key events', () => {
  const k = new KeyState()
  const commands = []
  for (const [key, ctrlKey] of [
    ['a', true],
    ['X', false],
    ['4', false],
    ['ArrowLeft', false],
    ['Dead', false],
  ]) {
    for (const type of ['keydown', 'keyup'])
      k.handle({ code: '', type, key, ctrlKey, shiftKey: key === 'X' }, (a) =>
        commands.push(command(a, false, true)),
      )
  }
  assert.deepEqual(commands.filter(Boolean), [
    'key 55 1',
    'key 0 1',
    'key 0 0',
    'key 55 0',
    'key 0 0',
    'key 56 1',
    'key 7 1',
    'key 7 0',
    'key 56 0',
    'key 7 0',
    'key 21 1',
    'key 21 0',
    'key 123 1',
    'key 123 0',
  ])
  assert.equal(keyboardCode({ code: 'KeyQ', key: 'a' }), 'KeyQ')
  assert.equal(keyboardCode({ code: 'Unidentified', key: 'Escape' }), 'Escape')
  assert.equal(keyboardCode({ code: '', key: 'Unidentified' }), '')
  assert.equal(keyboardCode({ code: '', key: 'text\\nkey' }), '')
})

test('source resize accepts bounded logical dimensions only', () => {
  assert.equal(resizeCommand([960, 540]), 'resize 960 540')
  for (const v of [
    null,
    [],
    [640, 10],
    [640, 2161],
    [5120, 900],
    ['900', 800],
    [641.5, 730],
    [900, 500, 12],
    [Infinity, 900],
    [900, '720\nprobe'],
  ]) {
    assert.equal(resizeCommand(v), undefined)
  }
})

test('framing handles unicode split over TCP, multiple packets, bad and oversized input', () => {
  const f = new Frames(),
    out = []
  const data = Buffer.from('{"op":"☃"}\n{"op":"2"}\n')
  for (const b of data) f.receive(Buffer.of(b), 50, (p) => out.push(p.op))
  assert.deepEqual(out, ['☃', '2'])
  assert.throws(() => f.receive(Buffer.from('{}\n'), 50, () => {}))
  assert.throws(() => f.receive(Buffer.alloc(51), 50, () => {}))
  assert.equal(parseBeacon(Buffer.from('SPAN1 win abc'), '10.0.0.1'), undefined)
})
test('a confirmation and the first large message can share a read', () => {
  const frames = new Frames()
  let approved = false
  const cap = () => (approved ? 2048 : 512)
  const payload = JSON.stringify({ op: 'data', data: 'a'.repeat(1024) }) + '\n'
  const ops = []
  frames.receive(Buffer.from('{"op":"confirm"}\n' + payload), cap, ({ op }) => {
    if (op === 'confirm') approved = true
    ops.push(op)
  })
  assert.deepEqual(ops, ['confirm', 'data'])
  approved = false
  for (const data of [payload, payload.slice(0, -1)])
    assert.throws(() => new Frames().receive(Buffer.from(data), cap, assert.fail), /too large/)
})
test('Windows can request a Mac connection only for a matching beacon and target', () => {
  const win = { mac: false, id: Array(32).fill('11').join(':'), ip: '10.0.0.1' }
  const mac = { mac: true, id: Array(32).fill('FF').join(':'), ip: '10.0.0.2' }
  assert.equal(shouldDial(win, mac), false)
  assert.equal(shouldDial(mac, win), true)
  assert.equal(shouldDial(win, { ...mac, mac: false }), true)
  const peers = new Map([[win.id, win]])
  const msg = Buffer.from(invite(win.id, mac.id))
  assert.equal(invitedPeer(msg, win.ip, mac.id, peers), win)
  assert.equal(invitedPeer(msg, win.ip, win.id, peers), undefined)
  assert.equal(invitedPeer(msg, mac.ip, mac.id, peers), undefined)
  assert.equal(invitedPeer(msg, win.ip, mac.id, new Map()), undefined)
  assert.equal(invitedPeer(msg.subarray(1), win.ip, mac.id, peers), undefined)
})
test('physical shortcut translation, bounds and untrusted input', () => {
  assert.equal(keyNumber('MetaRight', true, false), 17)
  assert.equal(keyNumber('ControlLeft', false, true), 55)
  assert.equal(command({ type: 'key', code: 'KeyA', down: true }, false, true), 'key 0 1')
  assert.equal(command({ type: 'down', x: 2, y: 0, button: 0 }), undefined)
  assert.equal(command({ type: 'move\nkey', x: 0, y: 0, button: 0 }), undefined)
  assert.equal(command({ type: 'wheel', x: 1, y: 0, dx: Infinity, dy: 0 }), undefined)
  const box = { x: -300, y: 40, width: 300, height: 200 }
  assert.deepEqual(locate({ x: -150, y: 140 }, box, 400, 200), { x: 0.5, y: 0.5 })
  assert.equal(locate({ x: -150, y: 41 }, box, 400, 200), undefined)
  assert.deepEqual(locate({ x: 3, y: 41 }, box, 400, 200, true), { x: 1, y: 0 })
})
async function until(fn, peers = []) {
  let error
  for (const peer of peers)
    peer.onError = (message) => {
      error ??= message
    }
  try {
    for (let i = 0; i < 150; i++) {
      if (error) assert.fail(error)
      if (fn()) return
      await sleep(20)
    }
    assert.fail('Timed out waiting for TLS state')
  } finally {
    for (const peer of peers) peer.onError = () => {}
  }
}
test('media fixtures pair over a private stream with mutual pins and no LAN peers', async (t) => {
  const [a, b] = await Promise.all([1, 2].map(async () => new Link(await identity(), true)))
  t.after(() => {
    a.close()
    b.close()
  })
  assert.throws(() => a.pairFixture(new Link(a.credentials)), /unused local/)
  a.pairFixture(b)
  assert.throws(() => a.pairFixture(b), /unused local/)
  await until(() => a.code && b.code, [a, b])
  assert.equal(a.code, b.code)
  assert.equal(a.peer.id, b.id)
  assert.equal(b.peer.id, a.id)
  assert.equal(a.send('data', 7), false)
  a.confirm(a.code)
  b.confirm(b.code)
  await until(() => a.online && b.online)
  let received
  a.onData = (p) => (received = p.data)
  b.send('data', 7)
  await until(() => received === 7)
  // Base64 lengths of a 150000-byte file split at 128 KiB.
  const requests = [],
    replies = []
  a.onData = (p) => replies.push(p.data.length)
  b.onData = (p) => {
    requests.push(p.data)
    b.send('chunk', 'a'.repeat(p.data))
  }
  assert.ok(a.send('next', 174764))
  assert.ok(a.send('next', 25240))
  assert.deepEqual(requests, [], 'fixture delivered a request inside send')
  await until(() => replies.length === 2)
  assert.deepEqual(replies, [174764, 25240])
})
test('real TLS peers gate payloads, persist pins, reconnect, refuse impersonation', async (t) => {
  const [a, b, c] = await Promise.all([1, 2, 3].map(async () => new Link(await identity(), true)))
  t.after(() => {
    for (const x of [a, b, c]) x.close()
  })
  const [, port, wrong] = await Promise.all([a.start(), b.start(), c.start()])
  const beacon = parseBeacon(Buffer.from('SPAN1 mac ' + b.id), '127.0.0.1')
  assert.ok(a.discovering && b.discovering)
  a.connect(beacon, port)
  await until(() => a.code && b.code, [a, b])
  assert.equal(a.code, b.code)
  a.confirm(a.code)
  b.confirm('incorrect')
  assert.equal(a.send('clipboard', 'blocked'), false)
  b.confirm(b.code)
  await until(() => a.online && b.online)
  assert.ok(!a.discovering && !b.discovering)
  let got
  b.onData = (p) => (got = p)
  a.send('unicode', '💻')
  await until(() => got)
  assert.equal(got.data, '💻')
  b.disconnect()
  await until(() => !a.online)
  assert.ok(a.discovering && b.discovering)
  let rejection = ''
  a.onError = (message) => {
    rejection = message
  }
  a.connect(beacon, wrong)
  await until(() => rejection)
  assert.match(rejection, /Certificate mismatch/)
  assert.ok(!a.online && !a.code)
  a.connect(beacon, port)
  await until(() => a.online && b.online, [a, b])
})

test('a reissued Span certificate is rejected without disclosing its issuer or replacing trust', async () => {
  const [a, b] = await Promise.all([1, 2].map(async () => new Link(await identity(), true)))
  a.trusted = b.id
  let message,
    destroyed = false
  a.onError = (error) => (message = error)
  const socket = {
    on() {},
    getPeerCertificate: () => ({
      fingerprint256: 'unexpected',
      subject: { CN: 'Span' },
      issuer: { CN: 'Untrusted name' },
    }),
    destroy() {
      destroyed = true
    },
  }
  a.attach(socket, b.id)
  assert.ok(destroyed && !a.online && !a.code)
  assert.equal(a.trusted, b.id)
  assert.match(message, /Certificate mismatch.*TLS inspection/)
  assert.doesNotMatch(message, /Untrusted name/)
})

test('an in-progress transfer survives slow delivery but a byte trickle still times out', async (t) => {
  const [[a, b], [c, d]] = await Promise.all([pairedPeers(t), pairedPeers(t)])
  b.enabled = d.enabled = false
  let received
  a.onData = (p) => (received = p.data)
  const message = 'a'.repeat(4 * 16384)
  b.sock.write('{"op":"file","data":"')
  for (let offset = 0; offset < message.length; offset += 16384) {
    assert.ok(a.online, 'active transfer disconnected mid-message')
    b.sock.write(message.slice(offset, offset + 16384))
    d.sock?.write(' ')
    await sleep(2000)
  }
  assert.ok(a.online)
  assert.equal(c.online, false)
  assert.equal(received, undefined)
  b.sock.write('"}\n')
  await until(() => received === message)
})

test('a silent peer times out even when this side is sending heartbeats', async (t) => {
  const [a, b] = await Promise.all([1, 2].map(async () => new Link(await identity(), true)))
  t.after(() => {
    a.close()
    b.close()
  })
  const [port] = await Promise.all([a.start(), b.start()])
  b.connect({ ip: '127.0.0.1', mac: true, id: a.id }, port)
  await until(() => a.code && b.code, [a, b])
  a.confirm(a.code)
  b.confirm(b.code)
  await until(() => a.online && b.online)
  b.enabled = false
  await sleep(8000)
  assert.equal(a.online, false)
})

async function pairedPeers(t, limits = []) {
  const peers = await Promise.all(
    [0, 1].map(async (i) => new Link(await identity(), true, limits[i])),
  )
  t.after(() => peers.forEach((peer) => peer.close()))
  const [a, b] = peers
  const [, port] = await Promise.all(peers.map((peer) => peer.start()))
  a.connect({ ip: '127.0.0.1', id: b.id, mac: false }, port)
  await until(() => a.code && b.code, peers)
  assert.equal(a.code, b.code)
  for (const peer of peers) peer.confirm(peer.code)
  await until(() => peers.every((peer) => peer.online), peers)
  return peers
}

import { ClipboardSync } from '../src/clipboard.ts'
test('both peers exchange new Unicode and PNG copies over TLS without re-sending them', async (t) => {
  const peers = await pairedPeers(t)
  const stores = ['local A', 'local B'].map((value) => ({ kind: 'text', value }))
  const writes = [0, 0]
  const sync = peers.map((peer, i) => {
    const clip = new ClipboardSync(
      async () => stores[i],
      async (content) => {
        stores[i] = content
        writes[i]++
      },
      (data) => peer.send('clip', data),
    )
    peer.onData = ({ op, data }) => {
      if (op === 'clip') void clip.run(data)
    }
    return clip
  })
  const poll = () => Promise.all(sync.map((c) => c.run()))
  await poll()
  assert.deepEqual(writes, [0, 0])
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  for (const i of [0, 1]) {
    for (const content of [
      { kind: 'text', value: 'Span 東京 • ' + i },
      { kind: 'png', value: png },
    ]) {
      stores[i] = content
      await sync[i].run()
      await until(() => stores[1 - i].value === content.value && !sync[1 - i].running, peers)
      assert.deepEqual(stores[1 - i], content)
      await poll()
    }
  }
  assert.deepEqual(writes, [2, 2])
  assert.deepEqual(
    sync.map((c) => c.counter),
    [2, 2],
  )
})

test('desktop portal leaves movement to the native sampler and still forwards buttons', async (t) => {
  const sent = []
  globalThis.window = {
    span: {
      send: (channel, event) => {
        assert.equal(channel, 'portal')
        sent.push(event)
      },
    },
  }
  t.after(() => {
    delete globalThis.window
  })
  await import('../ui/portal.ts')
  assert.equal(window.onmousemove, undefined)
  window.onmousedown({ type: 'mousedown', button: 0 })
  window.onmouseup({ type: 'mouseup', button: 0 })
  assert.deepEqual(sent, [
    { type: 'down', button: 0 },
    { type: 'up', button: 0 },
  ])
  for (const mac of [true, false]) {
    assert.equal(command({ type: 'move', x: 0.75, y: 0.3 }, mac, !mac), 'move 0.75 0.3 0')
    for (const type of ['up', 'down'])
      assert.equal(command({ type, x: 0.5, y: 0.3 }, mac, !mac), undefined)
  }
})

import { desktopStep } from '../src/layout.ts'
import { DesktopPointer } from '../src/pointer.ts'

test('encrypted desktop sweeps in either direction settle before a click and stop on leave', async (t) => {
  const [a, b] = await pairedPeers(t)
  const mac = { width: 1512, height: 982 }
  const win = { width: 2560, height: 1440 }
  for (const fromMac of [true, false]) {
    const [sender, receiver] = fromMac ? [a, b] : [b, a]
    const [source, dest] = fromMac ? [mac, win] : [win, mac]
    let position = { x: fromMac ? 0 : 1, y: 0.5 }
    const output = []
    const pointer = new DesktopPointer(position, dest, (p) => output.push(p))
    t.after(() => pointer.cancel())
    let received = 0
    let left = false
    receiver.onData = ({ op, data }) => {
      if (op === 'leave') {
        pointer.cancel()
        left = true
      } else if (op === 'desktop' && command(data, fromMac, !fromMac)) {
        if (data.type === 'move') {
          received++
          pointer.move(data)
        } else {
          pointer.flush()
          output.push(data)
        }
      }
    }
    const sweep = (dx) => {
      const { move } = desktopStep(
        position,
        fromMac ? dx : -dx,
        0,
        source,
        fromMac ? 'right' : 'left',
      )
      position = { x: move.x, y: move.y }
      assert.ok(sender.send('desktop', { ...move, interval: 8 }))
    }
    for (let n = 0; n < 96; n++) sweep(source.width / 128)
    await until(() => received === 96 && output.at(-1)?.x === position.x)
    assert.equal(position.x, fromMac ? 0.75 : 0.25)
    for (let n = 0; n < 64; n++) sweep(-source.width / 128)
    const click = { type: 'down', button: 0, ...position }
    sender.send('desktop', click)
    sender.send('desktop', { ...click, type: 'up' })
    sender.send('leave')
    await until(() => left)
    assert.equal(received, 160)
    assert.equal(pointer.timing.samples, 159)
    assert.equal(pointer.timing.pauses, 0)
    assert.deepEqual(output.slice(-3), [position, click, { ...click, type: 'up' }])
    const count = output.length
    await sleep(40)
    assert.equal(output.length, count)
  }
})

import { Transfer } from '../src/files.ts'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('TLS file delivery in both directions preserves bytes with interleaved control messages', async (t) => {
  const peers = await pairedPeers(t)
  const root = mkdtempSync(join(tmpdir(), 'span-test-'))
  const path = join(root, 'disposable.bin')
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 117)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i >>> 17) + (i % 193)
  writeFileSync(path, bytes)
  const files = peers.map((peer) => new Transfer((op, data) => peer.send(op, data)))
  t.after(() => {
    files.forEach((f) => f.cancel(false))
    rmSync(root, { recursive: true, force: true })
  })
  for (const source of [0, 1]) {
    const dest = 1 - source
    let marker
    peers[source].onData = ({ op, data }) => {
      if (op === 'file') files[source].receive(data)
    }
    peers[dest].onData = ({ op, data }) => {
      if (op === 'file') files[dest].receive(data)
      if (op === 'marker') marker = files[dest].done
    }
    files[source].offer([path])
    await until(() => files[dest].mode === 'offer', peers)
    assert.equal(files[source].done, 0)
    files[source].update = () => {
      if (files[source].done === 128 * 1024) peers[source].send('marker')
    }
    files[dest].accept()
    await until(() => files[dest].mode === 'ready', peers)
    assert.equal(marker, 128 * 1024)
    assert.deepEqual(readFileSync(files[dest].paths[0]), bytes)
    assert.equal(files[source].mode, undefined)
    files[dest].cancel(false)
    files[source].update = () => {}
  }
  assert.deepEqual(readFileSync(path), bytes)
})

test('a held key cannot repeat into a restored or newly focused viewer', () => {
  const k = new KeyState()
  const keys = []
  const press = (repeat) =>
    k.handle({ type: 'keydown', code: 'ArrowRight', repeat }, (a) => keys.push(a))
  press(true)
  assert.equal(keys.length, 0)
  press(false)
  press(true)
  assert.equal(keys.length, 2)
  k.reset()
  press(true)
  assert.equal(keys.length, 2)
  press(false)
  assert.equal(keys.length, 3)
})

import { FileQueue } from '../src/files.ts'
import { existsSync, mkdirSync } from 'node:fs'
import { peerArrangement } from '../src/layout.ts'
import { webAddress } from '../src/web-link.ts'

test('TLS queue keeps both directions independent, stages only selected roots, then accepts later offers', async (t) => {
  const peers = await pairedPeers(t)
  const queues = peers.map((p) => new FileQueue((op, data) => p.send(op, data)))
  const root = mkdtempSync(join(tmpdir(), 'span-queue-'))
  const [a, b] = queues
  t.after(() => {
    for (const q of queues) q.reset()
    rmSync(root, { force: true, recursive: true })
  })
  const folder = join(root, 'folder')
  mkdirSync(folder)
  const paths = [join(root, 'one.bin'), join(root, 'two.bin'), join(folder, 'one.bin')]
  paths.forEach((f, i) => writeFileSync(f, Buffer.alloc(300000 + i, i + 1)))
  const received = []
  for (const [i, peer] of peers.entries())
    peer.onData = ({ op, data }) => {
      if (op === 'file') queues[i].receive(data)
      if (op === 'webLink') received.push(webAddress(data))
      if (op === 'layout')
        received.push(
          peerArrangement(
            { side: 'right', alignment: 'full', revision: 0 },
            data,
            peer.id,
            peers[1 - i].id,
          ),
        )
    }
  const copies = [],
    marks = []
  b.mark = (n) => marks.push(n)
  b.clipboard = (files, n) => copies.push([files, n])
  a.offer(paths.slice(0, 2))
  a.offer([folder])
  await until(() => b.state().length === 3, peers)
  assert.deepEqual(
    b.state().map((r) => r.name),
    ['one.bin', 'two.bin', 'folder'],
  )
  const [x, y, z] = b.state().map((r) => r.offerNumber)
  b.accept([y, z], true)
  assert.deepEqual(
    b.state().map((r) => r.mode),
    ['offer', 'receive', 'offer'],
  )
  assert.equal(b.state()[2].queued, true)
  b.offer([paths[0]])
  peers[0].send('webLink', 'https://example.org/watch?t=42')
  peers[1].send('layout', {
    width: 1440,
    height: 900,
    scale: 2,
    side: 'top',
    alignment: 'end',
    revision: 1,
  })
  await until(() => copies.length === 1 && received.length === 2, peers)
  assert.ok(received.includes('https://example.org/watch?t=42'))
  assert.deepEqual(
    received.find((item) => typeof item === 'object'),
    { side: 'bottom', alignment: 'end', revision: 1 },
  )
  assert.deepEqual(copies, [[b.paths([y, z]), marks[0]]])
  const [two, dir] = b.paths([y, z])
  assert.deepEqual(readFileSync(two), readFileSync(paths[1]))
  assert.deepEqual(readFileSync(join(dir, 'one.bin')), readFileSync(paths[2]))
  assert.equal(b.paths([x]), undefined)
  const reverse = a.state().find((r) => r.mode === 'offer').offerNumber
  a.accept([reverse])
  await until(() => !!a.paths([reverse]), peers)
  a.offer([paths[2]])
  await until(() => b.state().length === 4, peers)
  const next = b.state().at(-1).offerNumber
  assert.notEqual(next, x)
  b.cancel([y])
  assert.equal(existsSync(two), false)
  assert.equal(b.paths([y, z]), undefined)
  assert.equal(b.paths([z])[0], dir)
  b.accept([x, z, next], true)
  await until(() => copies.length === 2, peers)
  assert.equal(copies[1][0].length, 3)
  assert.equal(new Set(copies[1][0]).size, 3)
  assert.equal(copies[1][1], marks[1])
  assert.deepEqual(readFileSync(copies[1][0][0]), readFileSync(paths[0]))
  assert.deepEqual(readFileSync(copies[1][0][2]), readFileSync(paths[2]))
  b.accept([next], true)
  assert.deepEqual(copies.at(-1), [b.paths([next]), undefined])
  b.reset()
  assert.equal(existsSync(dir), false)
  assert.ok(paths.every((p) => existsSync(p)))
})

test('first fresh link crosses TLS in either direction, including a re-copy and slow initialization', async (t) => {
  const peers = await pairedPeers(t)
  for (const first of [0, 1]) {
    const next = 1 - first
    const link = { kind: 'text', value: 'https://example.org/watch?v=disposable' }
    const store = [
      { kind: 'text', value: 'local' },
      { kind: 'text', value: 'other' },
    ]
    store[first] = link
    const revisions = [12, 78],
      sends = [0, 0],
      reads = [0, 0]
    const gate = Promise.withResolvers()
    let slow = true
    const sync = peers.map((p, i) => {
      const c = new ClipboardSync(
        async () => {
          reads[i]++
          return store[i]
        },
        async (content) => {
          store[i] = content
          revisions[i]++
        },
        (data) => {
          sends[i]++
          p.send('clip', data)
        },
        async () => {
          const before = revisions[i]
          if (i === next && slow) {
            slow = false
            await gate.promise
          }
          return before
        },
      )
      p.onData = ({ op, data }) => {
        if (op === 'clip') void c.run(data)
      }
      return c
    })
    const pending = sync[next].run()
    await sync[first].run()
    await sync[first].run()
    assert.deepEqual(reads, [0, 0])
    assert.deepEqual(sends, [0, 0])
    revisions[first]++
    await sync[first].run()
    await until(() => !!sync[next].pending, peers)
    gate.resolve()
    await pending
    assert.deepEqual(store[next], link)
    await sync[next].run()
    assert.equal(sends[next], 0)
    assert.equal(sends[first], 1)
    store[first] = { kind: 'text', value: 'https://example.org/second' }
    revisions[first]++
    await sync[first].run()
    await until(() => store[next].value === store[first].value && !sync[next].running, peers)
    assert.equal(sends[first], 2)
    assert.equal(sends[next], 0)
  }
})

test('a trusted outbound link redials after loss, negotiates the smaller limit and respects pause', async (t) => {
  const [a, b] = await pairedPeers(t, [5, 3])
  assert.equal(a.windowLimit, 3)
  assert.equal(b.windowLimit, 3)
  b.disconnect()
  await until(() => !a.online)
  assert.equal(a.windowLimit, 2)
  await until(() => a.online && b.online)
  assert.equal(a.windowLimit, 3)
  assert.equal(b.windowLimit, 3)
  assert.equal(a.code, '')
  b.disconnect()
  await until(() => !a.online)
  a.enabled = false
  a.disconnect()
  a.recover()
  await sleep(1050)
  assert.ok(!a.online && !b.online)
})

test('lost traffic and a failed first retry recover without replay or another pairing', async (t) => {
  const [a, b] = await Promise.all([0, 1].map(async () => new Link(await identity(), true)))
  let offline = false
  let refused = 0
  const received = []
  b.onData = ({ data }) => received.push(data)
  // Stop forwarding both ways without changing network settings or ending TLS ourselves.
  const relay = createServer((client) => {
    if (offline) {
      refused++
      return client.destroy()
    }
    const peer = createConnection(destination, '127.0.0.1')
    for (const [from, to] of [
      [client, peer],
      [peer, client],
    ]) {
      from.on('data', (bytes) => {
        if (!offline) to.write(bytes)
      })
      from.on('error', () => from.destroy())
      from.on('close', () => to.destroy())
    }
  })
  t.after(() => {
    a.close()
    b.close()
    relay.close()
  })
  const destination = await b.start()
  await a.start()
  await new Promise((resolve, reject) => {
    relay.once('error', reject)
    relay.listen(0, '127.0.0.1', resolve)
  })
  a.connect({ ip: '127.0.0.1', id: b.id, mac: false }, relay.address().port)
  await until(() => a.code && a.code === b.code, [a, b])
  a.confirm(a.code)
  b.confirm(b.code)
  await until(() => a.online && b.online)
  offline = true
  assert.equal(a.send('probe', 'stale'), true)
  for (let i = 0; i < 110 && !refused; i++) await sleep(100)
  assert.ok(refused > 0)
  assert.ok(!a.online && !b.online)
  assert.equal(a.send('probe', 'offline'), false)
  offline = false
  await until(() => a.online && b.online)
  assert.equal(a.trusted, b.id)
  assert.equal(b.trusted, a.id)
  assert.equal(a.send('probe', 'fresh'), true)
  await until(() => received.length > 0)
  assert.deepEqual(received, ['fresh'])
})

test('resume retries the trusted peer only after unlock, even with repeated wake events', async (t) => {
  const [a, b] = await pairedPeers(t)
  const seen = []
  b.onData = ({ data }) => seen.push(data)
  // Run the same lock handlers the desktop uses without sleeping a CI host.
  a.disconnect()
  await until(() => !b.online)
  a.lock()
  a.lock()
  assert.ok(a.pausedByLock && !a.enabled)
  a.recover()
  await sleep(1100)
  assert.ok(!a.online && !b.online)
  assert.equal(a.send('probe', 'locked'), false)
  a.unlock()
  a.unlock()
  assert.ok(!a.pausedByLock && a.enabled)
  a.recover()
  await until(() => a.online && b.online, [a, b])
  assert.equal(a.code, '')
  assert.equal(b.code, '')
  a.send('probe', 'unlocked')
  await until(() => seen.length > 0)
  assert.deepEqual(seen, ['unlocked'])
  a.disconnect()
  await until(() => !b.online)
  a.recover()
  await until(() => a.online && b.online, [a, b])
  assert.equal(a.trusted, b.id)
  a.enabled = false
  a.disconnect()
  a.lock()
  a.unlock()
  assert.ok(!a.enabled && !a.online)
})
