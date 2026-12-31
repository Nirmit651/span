import test from 'node:test'
import assert from 'node:assert/strict'
import { Transfer, validate } from '../src/files.ts'
import { ClipboardSync, sensitive, validContent } from '../src/clipboard.ts'
import { directSDP, usesMediaPort } from '../src/input.ts'
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('media diagnostics require a UDP host and reject mixed ports', () => {
  const host = 'a=candidate:1 1 udp 123 test.local 47622 typ host generation 0\r\n'
  assert.ok(usesMediaPort(host + host, 47622))
  assert.ok(!usesMediaPort(host + host.replace('47622', '47623'), 47622))
  assert.ok(!usesMediaPort(host.replace('udp', 'tcp'), 47622))
  assert.ok(!usesMediaPort('', 47622))
})

test('outgoing signaling omits addresses, mDNS names, related addresses and interface hints', () => {
  const desc = [
    'o=- 987 2 IN IP4 192.168.1.8',
    'c=IN IP6 fd00::5',
    'a=rtcp:9 IN IP4 192.168.1.8',
    'a=candidate:1 1 udp 99 10.0.0.2 47622 typ host generation 0 network-id 2',
    'a=candidate:2 1 udp 99 device.local 47622 typ host',
    'a=candidate:3 1 udp 98 fd00::1 47622 typ host',
    'a=candidate:4 1 udp 98 10.0.0.2 123 typ srflx raddr 10.0.0.3 rport 123',
    'a=remote-candidates:1 10.0.0.4 47623',
    'a=ice-ufrag:example',
  ].join('\r\n')
  const safe = directSDP(desc)
  assert.equal(directSDP(desc.replaceAll('\r\n', '\n')), safe)
  assert.equal(directSDP('a=candidate:1 1 udp 32 name.local 47622x typ host'), '')
  assert.doesNotMatch(safe, /10\.0\.|192\.168\.|fd00:|\.local|network-id/)
  assert.match(safe, /a=ice-ufrag:example/)
  assert.match(directSDP(safe, '192.168.1.9'), /udp 99 192\.168\.1\.9 47622 typ host/)
})
test('candidate routing only keeps direct IPv4 UDP hosts', () => {
  const s =
    'a=candidate:1 1 udp 55 abc.local 111 typ host\r\na=candidate:2 1 tcp 55 abc.local 123 typ host\r\n'
  assert.equal(directSDP(s, '10.0.0.3'), 'a=candidate:1 1 udp 55 10.0.0.3 111 typ host\r\n')
})
test('clipboard suppresses initial sync, echo, duplicates and concurrent overwrite', async () => {
  let current = { kind: 'text', value: 'private' },
    writes = 0
  const sent = []
  const c = new ClipboardSync(
    async () => current,
    async (x) => {
      writes++
      current = x
    },
    (x) => sent.push(x),
  )
  await c.run()
  assert.equal(sent.length, 0)
  current = { kind: 'text', value: 'hello' }
  await c.run()
  assert.equal(sent[0].seq, 1)
  const msg = { seq: 1, seen: 1, content: { kind: 'text', value: 'hello from PC' } }
  await c.run(msg)
  await c.run(msg)
  await c.run()
  assert.equal(writes, 1)
  assert.equal(sent.length, 1)
  current = { kind: 'text', value: 'newer local' }
  await c.run({ ...msg, seq: 2, content: { kind: 'text', value: 'stale' } })
  assert.equal(writes, 1)
  assert.ok(sensitive(['org.nspasteboard.ConcealedType']))
  assert.ok(sensitive(['ExcludeClipboardContentFromMonitorProcessing']))
  assert.ok(!validContent({ kind: 'png', value: 'abcdef' }))
  assert.ok(
    validContent({
      kind: 'png',
      value:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    }),
  )
})
test('sensitive and unsupported local copies survive incoming updates until replaced locally', async () => {
  let local = null
  const sent = []
  const sync = new ClipboardSync(
    async () => local,
    async (c) => {
      local = c
    },
    (c) => sent.push(c),
  )
  const content = { kind: 'text', value: 'incoming' }
  await sync.run()
  await sync.run({ seq: 1, seen: 0, content })
  assert.equal(local, null)
  local = { kind: 'text', value: 'public' }
  await sync.run()
  assert.equal(sent.length, 1)
  local = null
  await sync.run()
  await sync.run({ seq: 2, seen: 1, content })
  assert.equal(local, null)
  assert.equal(sent.length, 1)
  local = undefined
  await sync.run()
  await sync.run({ seq: 3, seen: 1, content })
  assert.deepEqual(local, content)
})
test('malformed image headers and ambiguous base64 are refused before native decoding', () => {
  const raw = Buffer.from(
    '89504e470d0a1a0a0000000d494844520000000100000001080600000000000000',
    'hex',
  )
  const valid = (value) => validContent({ kind: 'png', value })
  assert.ok(!valid(raw.toString('base64') + '!'))
  for (const [at, n] of [
    [8, 11],
    [12, 0],
    [16, 0],
    [20, 0],
    [20, 8193],
  ]) {
    const copy = Buffer.from(raw)
    copy.writeUInt32BE(n, at)
    assert.ok(!valid(copy.toString('base64')))
  }
})
test('cross-platform paths, totals, aliases and tree shape are validated', () => {
  const file = (name) => ({ name, dir: false, size: 1 })
  for (const n of [
    '../x',
    'c:/hello',
    'file:secret',
    'LPT1.txt',
    'CON',
    'ok\\file',
    '/tmp/test',
    'foo.',
    'x/y',
    '..',
    'lnk\u202Etxt',
  ])
    assert.throws(() => validate([file(n)]), n)
  assert.throws(() => validate([file('a'), file('A')]))
  assert.throws(() => validate([{ ...file('large'), size: 2 ** 30 }]))
})
test('no content before acceptance, multi-chunk folder copy, cancel and cleanup', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'sample-')),
    path = join(dir, 'sample.bin')
  const queue = []
  const a = new Transfer((_, p) => {
    queue.push(() => b.receive(p))
    return true
  })
  const b = new Transfer((_, p) => {
    queue.push(() => a.receive(p))
    return true
  })
  t.after(() => {
    a.cancel(false)
    b.cancel(false)
    rmSync(dir, { recursive: true, force: true })
  })
  const flush = () => {
    while (queue.length) {
      queue.shift()()
      t.mock.timers.tick(5)
    }
  }
  writeFileSync(path, Buffer.alloc(400000, 22))
  writeFileSync(join(dir, 'empty'), '')
  a.offer([dir])
  flush()
  assert.equal(b.mode, 'offer')
  assert.equal(b.root, '')
  assert.equal(a.done, 0)
  const copied = []
  const copy = () => copied.push([b.mode, b.paths.length, b.done])
  b.accept(copy)
  assert.deepEqual(copied, [])
  flush()
  assert.equal(b.mode, 'ready')
  assert.deepEqual(copied, [['ready', 1, 400000]])
  assert.deepEqual(readFileSync(join(b.paths[0], 'sample.bin')), readFileSync(path))
  const root = b.root
  b.cancel()
  flush()
  assert.ok(!existsSync(root) && existsSync(path))
  a.offer([path])
  flush()
  b.accept(copy)
  queue.shift()()
  queue.shift()()
  const partial = b.root
  b.cancel()
  flush()
  assert.ok(!existsSync(partial) && existsSync(path))
  assert.equal(a.mode, undefined)
  a.offer([path])
  flush()
  b.accept()
  flush()
  assert.equal(b.mode, 'ready')
  assert.equal(copied.length, 1)
})

import { edge, entry } from '../src/input.ts'
test('edge crossing on each side of a secondary display with negative origin', () => {
  const box = { x: -1920, y: -200, width: 1920, height: 1080 }
  assert.equal(edge({ x: -1, y: 20 }, box, 'right'), true)
  assert.equal(edge({ x: -1920, y: 20 }, box, 'left'), true)
  assert.equal(edge({ x: -30, y: -200 }, box, 'top'), true)
  assert.equal(edge({ x: -10, y: 879 }, box, 'bottom'), true)
  assert.equal(edge({ x: 0, y: 879 }, box, 'bottom'), false)
  assert.deepEqual(entry('top', 0.333), { x: 0.333, y: 0 })
  assert.deepEqual(entry('right', 1.1), { x: 1, y: 1 })
})

test('an in-memory PNG offers metadata first and only becomes a file after acceptance', (t) => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const messages = []
  const sender = new Transfer((_, p) => !!messages.push([receiver, p]))
  const receiver = new Transfer((_, p) => !!messages.push([sender, p]))
  t.after(() => {
    sender.cancel(false)
    receiver.cancel(false)
  })
  const flush = () => {
    while (messages.length) {
      const [dest, data] = messages.shift()
      dest.receive(data)
    }
  }
  sender.offerPng(png)
  assert.deepEqual(messages[0][1].payload, [
    { name: 'Span image.png', dir: false, size: png.length },
  ])
  flush()
  assert.equal(receiver.root, '')
  receiver.cancel()
  flush()
  assert.equal(sender.mode, undefined)
  sender.offerPng(png)
  flush()
  receiver.accept()
  flush()
  assert.equal(receiver.mode, 'ready')
  assert.deepEqual(readFileSync(receiver.paths[0]), png)
  receiver.cancel(false)
  for (const invalid of [Buffer.alloc(3900001), Buffer.from('text'), null]) sender.offerPng(invalid)
  assert.equal(messages.length, 0)
})

test('do not send a replacement file under the same name after an offer', async (t) => {
  const { renameSync } = await import('node:fs')
  const dir = mkdtempSync(join(tmpdir(), 'span-replace-'))
  const path = join(dir, 'offered.txt')
  const messages = []
  const sender = new Transfer((_, packet) => !!messages.push(packet))
  t.after(() => {
    sender.cancel(false)
    rmSync(dir, { recursive: true, force: true })
  })
  writeFileSync(path, 'sample1')
  sender.offer([path])
  renameSync(path, join(dir, 'original.txt'))
  writeFileSync(path, 'sample2')
  sender.receive({ action: 'next', id: sender.id })
  assert.deepEqual(
    messages.map((m) => m.action),
    ['offer', 'cancel'],
  )
  assert.equal(sender.mode, undefined)
  assert.equal(readFileSync(path, 'utf8'), 'sample2')
})

test('replacing an offer invalidates a pending local gesture even with a reused peer ID', () => {
  const receiver = new Transfer(() => true)
  const offer = {
    action: 'offer',
    id: 'a'.repeat(36),
    payload: [{ name: 'one.txt', dir: false, size: 1 }],
  }
  receiver.receive(offer)
  const number = receiver.state().offerNumber
  receiver.cancel(false)
  receiver.receive({ ...offer, payload: [{ name: 'two.txt', dir: false, size: 1 }] })
  assert.notEqual(receiver.state().offerNumber, number)
  receiver.cancel(false)
})

test('a slow transfer has at most four outstanding chunks and stops immediately on cancellation', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = []
  const receiver = new Transfer((_, packet) => !!sent.push(packet.action))
  t.after(() => receiver.cancel(false))
  const id = 'b'.repeat(36)
  const payload = Buffer.alloc(128 * 1024, 15).toString('base64')
  receiver.receive({
    action: 'offer',
    id,
    payload: [{ name: 'sample', size: 1024 * 1024, dir: false }],
  })
  t.mock.timers.tick(100)
  assert.deepEqual(sent, [])
  receiver.accept()
  const staging = receiver.root
  assert.deepEqual(sent, ['next'])
  for (let n = 0; n < 12; n++) t.mock.timers.tick(5)
  assert.deepEqual(sent, Array(4).fill('next'))
  receiver.receive({ action: 'chunk', id, payload })
  receiver.receive({ action: 'chunk', id, payload })
  assert.equal(sent.length, 5)
  assert.equal(receiver.done, 256 * 1024)
  receiver.cancel()
  receiver.receive({ action: 'chunk', id, payload })
  t.mock.timers.tick(100)
  assert.deepEqual(sent, [...Array(5).fill('next'), 'cancel'])
  assert.equal(receiver.mode, undefined)
  assert.equal(existsSync(staging), false)
})

test('malformed chunks, unrequested data and delayed request errors remove staging', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const failure of ['extra', 'encoding', 'transport']) {
    const id = 'a'.repeat(36)
    let requests = 0,
      errors = 0
    const receiver = new Transfer((_, packet) => packet.action !== 'next' || ++requests !== 2)
    receiver.error = () => errors++
    receiver.receive({
      action: 'offer',
      id,
      payload: [
        { name: 'one.txt', size: 1, dir: false },
        { name: 'two.txt', size: 1, dir: false },
      ],
    })
    receiver.accept()
    const root = receiver.root
    receiver.receive({ action: 'chunk', id, payload: failure === 'encoding' ? 'YQ==!' : 'YQ==' })
    if (failure === 'extra') receiver.receive({ action: 'chunk', id, payload: 'YQ==' })
    t.mock.timers.tick(5)
    assert.equal(errors, 1, failure)
    assert.equal(receiver.mode, undefined)
    assert.ok(!existsSync(root))
    assert.equal(requests, failure === 'transport' ? 2 : 1)
  }
})

import { FileQueue } from '../src/files.ts'
import { webAddress } from '../src/web-link.ts'
import { randomUUID } from 'node:crypto'
test('edge drops save only complete roots to fresh local folders with session consent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'span-drops-'))
  const folder = join(dir, 'Downloads')
  mkdirSync(folder)
  const file = join(dir, 'one.txt')
  const tree = join(dir, 'folder')
  mkdirSync(tree)
  writeFileSync(file, 'hello')
  writeFileSync(join(tree, 'two.txt'), 'folder')
  const wire = []
  const a = new FileQueue((_, msg) => !!wire.push([b, msg]))
  const b = new FileQueue((_, msg) => !!wire.push([a, msg]))
  t.after(() => {
    a.reset()
    b.reset()
    rmSync(dir, { recursive: true, force: true })
  })
  function flush() {
    while (wire.length) {
      const [target, msg] = wire.shift()
      target.receive(msg)
      t.mock.timers.tick(5)
    }
  }
  a.offer([file], true)
  flush()
  assert.equal(b.state()[0].mode, 'offer')
  b.saveDrops(folder)
  a.offer([file])
  a.offer([file, tree, file], true)
  flush()
  assert.deepEqual(
    b.state().map((r) => r.mode),
    ['offer', 'offer', 'ready', 'ready', 'ready'],
  )
  const keys = b
    .state()
    .filter((r) => r.saved)
    .map((r) => r.offerNumber)
  const paths = b.paths(keys)
  assert.equal(new Set(paths).size, 3)
  assert.equal(readFileSync(paths[0], 'utf8'), 'hello')
  assert.equal(readFileSync(join(paths[1], 'two.txt'), 'utf8'), 'folder')
  assert.equal(readFileSync(paths[2], 'utf8'), 'hello')
  assert.equal(readdirSync(folder).length, 3)
  a.offer([file, tree], true)
  while (wire[0][1].action === 'offer') {
    const [q, msg] = wire.shift()
    q.receive(msg)
  }
  b.saveDrops()
  flush()
  assert.equal(readdirSync(folder).length, 3)
  assert.equal(b.state().at(-1).mode, 'offer')
  b.saveDrops(folder)
  b.reset()
  assert.equal(b.savingDrops, false)
  assert.ok(paths.every((path) => existsSync(path)))
  assert.equal(readFileSync(file, 'utf8'), 'hello')
})
test('remote flags cannot select a destination or exceed the cumulative edge budget', (t) => {
  const q = new FileQueue(() => true)
  t.after(() => q.reset())
  const offer = (edge, n = 0) =>
    q.receive({
      action: 'offer',
      id: randomUUID(),
      edge,
      folder: 'ignored',
      payload: [{ name: 'one', size: n, dir: false }],
    })
  q.saveDrops(tmpdir())
  assert.equal(offer('true'), true)
  assert.equal(offer(true, 512 * 1024 * 1024), false)
  q.cancel(q.state().map((r) => r.offerNumber))
  assert.equal(offer(true, 1), true)
  assert.equal(q.state()[0].mode, 'offer')
})
test('failed edge save keeps a staged copy and disables automatic saving', (t) => {
  const q = new FileQueue(() => true)
  t.after(() => q.reset())
  q.saveDrops(join(tmpdir(), randomUUID(), 'missing'))
  const id = randomUUID()
  const msg = (action, payload) => q.receive({ id, action, edge: true, payload })
  msg('offer', [{ name: 'hello', size: 1, dir: false }])
  msg('chunk', 'YQ==')
  msg('finish')
  const [row] = q.state()
  assert.equal(row.saved, false)
  assert.equal(q.savingDrops, false)
  assert.equal(readFileSync(q.paths([row.offerNumber])[0], 'utf8'), 'a')
})
test('an accepted batch survives a slow first file while untouched offers expire', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'span-queue-'))
  const requests = [],
    responses = []
  const sender = new FileQueue((_, p) => !!responses.push(p))
  const receiver = new FileQueue((_, p) => !!requests.push(p))
  t.after(() => {
    sender.reset()
    receiver.reset()
    rmSync(dir, { recursive: true, force: true })
  })
  const paths = ['large', 'next', 'untouched'].map((name, i) => {
    const path = join(dir, name)
    writeFileSync(path, i ? name : Buffer.alloc(131073, 4))
    return path
  })
  sender.offer(paths)
  for (const offer of responses.splice(0)) receiver.receive(offer)
  const keys = receiver
    .state()
    .slice(0, 2)
    .map((r) => r.offerNumber)
  receiver.accept(keys, true)
  receiver.accept(keys)
  assert.deepEqual(
    requests.map((p) => p.action),
    ['next', 'queued'],
  )
  for (const p of requests.splice(0)) sender.receive(p)
  assert.equal(responses.length, 1)
  t.mock.timers.tick(70000)
  receiver.receive(responses.shift())
  sender.receive(requests.shift())
  t.mock.timers.tick(70000)
  assert.deepEqual(
    receiver.state().map((r) => r.name),
    ['large', 'next'],
  )
  assert.deepEqual(
    sender.state().map((r) => r.name),
    ['large', 'next'],
  )
  const copies = []
  receiver.clipboard = (paths) => copies.push(paths.map((p) => readFileSync(p)))
  for (let n = 0; n < 10 && (requests.length || responses.length); n++) {
    for (const p of responses.splice(0)) receiver.receive(p)
    for (const p of requests.splice(0)) sender.receive(p)
  }
  assert.deepEqual(copies, [paths.slice(0, 2).map((p) => readFileSync(p))])
  assert.deepEqual(sender.state(), [])
})

test('cancelled and expired queue entries cannot copy or authorize a replacement', (t) => {
  const sent = [],
    copies = []
  const q = new FileQueue((_, p) => {
    sent.push(p)
    return true
  })
  t.after(() => q.reset())
  q.clipboard = (paths) => copies.push(paths)
  const offer = (id = randomUUID(), size = 1) => ({
    action: 'offer',
    id,
    payload: [{ name: 'msg.txt', size, dir: false }],
  })
  const one = offer(),
    two = offer()
  q.receive(one)
  q.receive(two)
  const ids = q.state().map((r) => r.offerNumber)
  q.accept(ids, true)
  assert.deepEqual(
    sent.map((p) => p.id),
    [one.id],
  )
  q.cancel([ids[0]])
  assert.equal(sent.at(-1).id, two.id)
  q.receive({ id: two.id, action: 'chunk', payload: 'YQ==' })
  q.receive({ id: two.id, action: 'finish' })
  assert.ok(q.paths([ids[1]]))
  q.receive(one)
  q.accept(ids, true)
  q.cancel(ids)
  assert.equal(q.state().length, 2)
  assert.equal(q.paths([ids[1], ids[1]]), undefined)
  assert.deepEqual(copies, [])
  assert.equal(q.receive(offer(randomUUID(), 512 * 1024 * 1024)), false)
  assert.equal(sent.at(-1).reason, 'full')
  assert.equal(
    q.receive({ ...offer(), payload: [{ name: '../escape', size: 0, dir: false }] }),
    false,
  )
  assert.equal(q.state().length, 2)
  q.reset()
  assert.deepEqual(q.state(), [])
})
test('web handoff validates and normalizes a browser URL without credentials', () => {
  assert.equal(webAddress('https://EXAMPLE.com:443/a?b=c#t=42'), 'https://example.com/a?b=c#t=42')
  assert.equal(webAddress('http://example.com'), 'http://example.com/')
  for (const input of [
    null,
    [],
    {},
    'file:///a',
    'javascript:alert(1)',
    'https://user:pw@example.org',
    'custom:foo',
    'https://host\n.example',
    'https://app.example/\u202e',
    'https://a\\b',
    'https://a/' + 'a'.repeat(2048),
  ])
    assert.equal(webAddress(input), undefined)
})

test('clipboard counter protects new local data, private formats and shutdown before the first poll', async () => {
  const content = { kind: 'text', value: 'https://example.org/' }
  const packet = { content, seen: 0, seq: 1 }
  const sent = [],
    written = [],
    states = []
  let current = null,
    revision = 32
  const sync = new ClipboardSync(
    async () => current,
    async (data) => written.push(data),
    (data) => sent.push(data),
    async () => revision,
  )
  sync.status = (s) => states.push(s)
  await sync.run(packet)
  assert.deepEqual(states, ['ready', 'protected'])
  assert.deepEqual(written, [])
  current = { kind: 'text', value: 'newer' }
  revision++
  await sync.run({ ...packet, seq: 2 })
  assert.deepEqual(written, [])
  await sync.run()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content.value, 'newer')
  sync.active = false
  revision++
  await sync.run()
  assert.equal(sent.length, 1)
})
test('a first incoming packet cannot be swallowed by initialization', async () => {
  let value
  const sync = new ClipboardSync(
    async () => value,
    async (c) => {
      value = c
    },
    () => assert.fail('echo'),
  )
  const content = { kind: 'text', value: 'initial test' }
  await sync.run({ seq: 1, seen: 0, content })
  await sync.run()
  assert.deepEqual(value, content)
})

test('a busy clipboard retries, preserves a concurrent copy and accepts the next update', async () => {
  let value,
    revision = 1,
    attempts = 0
  const sent = []
  const local = { kind: 'text', value: 'new local copy' }
  const remote = { kind: 'text', value: 'remote copy' }
  const sync = new ClipboardSync(
    async () => value,
    async (c) => {
      if (++attempts === 1) {
        value = local
        revision++
        throw Error('busy')
      }
      value = c
      revision++
    },
    (data) => sent.push(data),
    async () => revision,
  )
  await sync.run({ seq: 1, seen: 0, content: remote })
  assert.equal(value, local)
  await sync.run()
  assert.equal(sent[0].content, local)
  await sync.run({ seq: 2, seen: 1, content: remote })
  await sync.run()
  assert.equal(value, remote)
  assert.equal(sent.length, 1)
})

test('a native clipboard revision can arrive just before its text is readable', async () => {
  let revision = 1,
    reads = 0
  const sent = []
  const content = { kind: 'text', value: 'delayed clipboard data' }
  const sync = new ClipboardSync(
    async () => (++reads === 1 ? undefined : content),
    async () => assert.fail('unexpected write'),
    (data) => sent.push(data.content),
    async () => revision,
  )
  await sync.run()
  revision++
  await sync.run()
  await sync.run()
  assert.deepEqual(sent, [content])
  assert.equal(reads, 2)
})

test('a clipboard update queued during initialization survives stale and invalid packets', async () => {
  let revision = 1,
    value
  const sync = new ClipboardSync(
    async () => value,
    async (c) => {
      value = c
      revision++
    },
    () => assert.fail('echo'),
    async () => revision,
  )
  const init = sync.run()
  const packet = { seq: 3, seen: 0, content: { kind: 'text', value: 'newest' } }
  await Promise.all([
    sync.run(packet),
    sync.run({ ...packet, seq: 2 }),
    sync.run({ ...packet, seq: 4, content: {} }),
    init,
  ])
  assert.equal(sync.seen, 3)
  assert.equal(value, packet.content)
  await sync.run()
})

test('a copy just after a remote write still travels back on the next poll', async () => {
  let revision = 1,
    value,
    reads = 0
  const sent = []
  const local = { kind: 'text', value: 'copied immediately' }
  const sync = new ClipboardSync(
    async () => value,
    async (c) => {
      value = c
      revision++
    },
    (data) => sent.push(data),
    async () => {
      if (++reads === 3) {
        value = local
        revision++
      }
      return revision
    },
  )
  await sync.run({ seq: 1, seen: 0, content: { kind: 'text', value: 'incoming' } })
  await sync.run()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].content, local)
})
