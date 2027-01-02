import test from 'node:test'
import assert from 'node:assert/strict'
import { TAB_DELAY_MS, TAB_PACKET_LIMIT } from '../src/playout.ts'
import { tabReceiver, tabSender } from '../ui/tab-stream.ts'

const samples = new Uint8Array(3840).fill(17)

function fixture(wait) {
  const messages = [],
    tracks = [],
    played = [],
    failures = []
  const out = {
    readyState: 'open',
    bufferedAmount: 0,
    send: (packet) => messages.push(packet.slice().buffer),
  }
  const sender = tabSender(
    {
      createDataChannel(label, options) {
        assert.deepEqual(options, { ordered: true, maxPacketLifeTime: TAB_DELAY_MS })
        out.label = label
        return out
      },
    },
    (id) => failures.push(id),
  )
  const pc = {}
  const receiver = tabReceiver(
    pc,
    (track) => tracks.push(track),
    () => failures.push('viewer'),
    async () => {
      await wait
      return {
        track: 'audio',
        clear: (tab) => assert.equal(tab, true),
        write: (bytes) => played.push(bytes.slice()),
        close: () => tracks.push('closed'),
      }
    },
  )
  const incoming = { label: out.label, readyState: 'open', send: (data) => out.onmessage({ data }) }
  const connect = () => pc.ondatachannel({ channel: incoming })
  const deliver = (data) => incoming.onmessage({ data })
  return { sender, receiver, connect, deliver, messages, tracks, played, failures, out, incoming }
}

test('a moved app needs separate PCM support and discards sound after return', async () => {
  const f = fixture()
  f.out.onmessage({ data: 'ready' })
  assert.equal(f.sender.select(1, true), 0)
  assert.equal(f.sender.select(2), 2)
  f.connect()
  assert.equal(f.sender.select(3, true), 3)
  await f.receiver.select(3)
  f.sender.write(3, samples)
  f.deliver(f.messages[0])
  f.sender.select(0)
  f.receiver.clear()
  f.deliver(f.messages[0])
  assert.deepEqual(f.played, [samples])
  assert.deepEqual(f.failures, [])
})

test('tab sound requires viewer support and a matching selection on both ends', async () => {
  const f = fixture()
  assert.equal(f.sender.select(1), 0)
  f.connect()
  f.sender.write(1, samples)
  assert.equal(f.messages.length, 0)
  assert.equal(f.sender.select(2), 2)
  f.sender.write(2, samples)
  f.deliver(f.messages[0])
  await f.receiver.select(2)
  f.deliver('ready')
  f.deliver(f.messages[0].slice(0, -1))
  assert.deepEqual(f.played, [])
  f.deliver(f.messages[0])
  assert.deepEqual(f.played, [samples])
  f.receiver.clear()
  f.sender.select(0)
  f.sender.write(2, samples)
  assert.equal(f.messages.length, 1)
  assert.deepEqual(f.tracks, ['audio', undefined, 'closed'])
  await f.receiver.select(3)
  f.deliver(f.messages[0])
  assert.equal(f.played.length, 1)
  f.sender.select(3)
  f.sender.write(2, samples)
  f.sender.write(3, samples.subarray(1))
  assert.equal(f.messages.length, 1)
})

test('expired, backlogged and missing packets leave measurable gaps without replay', async () => {
  const f = fixture()
  f.connect()
  f.sender.select(1)
  await f.receiver.select(1)
  f.sender.write(1, samples)
  f.sender.write(1, samples, Date.now() - TAB_DELAY_MS - 1)
  f.out.bufferedAmount = TAB_PACKET_LIMIT * f.messages[0].byteLength
  f.sender.write(1, samples)
  f.out.bufferedAmount = 0
  f.sender.write(1, samples)
  f.sender.write(1, samples)
  f.deliver(f.messages[0])
  f.deliver(f.messages[2])
  f.deliver(f.messages[1])
  assert.deepEqual(f.sender.stats, { tabPackets: 3, lateAudioPackets: 2 })
  assert.deepEqual(f.receiver.stats, {
    tabPackets: 2,
    audioLost: 3,
    audioDrains: 0,
    tabSignal: 'detected',
  })
  assert.equal(f.played.length, 2)
})

test('Return sound while the worklet is starting never attaches a late track', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const f = fixture(promise)
  f.connect()
  const started = f.receiver.select(7)
  f.receiver.clear()
  resolve()
  await started
  assert.deepEqual(f.tracks, ['closed'])
  assert.equal(f.receiver.active, false)
})

test('channel failure ends only the active audio route, once', async () => {
  const f = fixture()
  f.connect()
  f.sender.select(8)
  await f.receiver.select(8)
  f.out.send = () => {
    throw Error('closed')
  }
  f.sender.write(8, samples)
  f.out.onclose()
  f.incoming.onclose()
  f.incoming.onclose()
  assert.deepEqual(f.failures, [8, 'viewer'])
  assert.deepEqual(f.tracks, ['audio', undefined, 'closed'])
})
