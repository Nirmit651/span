import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioPackets, audioMode } from '../src/audio.ts'
import { TAB_DELAY_MS, TAB_PACKET_LIMIT } from '../src/playout.ts'
import { appSoundSender } from '../ui/app-audio.ts'
import { pulseSource } from '../ui/av.ts'

test('a timing flash cannot send the tail of a tone when enabled halfway through', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const { pipe, sender } = audioFixture(t)
  const audio = appSoundSender(sender, async () => pipe)
  let version = 0
  const flash = await pulseSource(null, 0, false, false, () => {
    const id = version
    return (bytes) => audio.write(id, bytes)
  })
  const canvas = { fillRect() {} }
  now = 1800
  flash(canvas)
  t.mock.timers.tick(70)
  await audio.set(++version, true)
  t.mock.timers.tick(100)
  assert.equal(pipe.write.mock.callCount(), 0)
  now += 1200
  flash(canvas)
  t.mock.timers.tick(160)
  assert.equal(pipe.write.mock.callCount(), 8)
  audio.close()
})

function audioFixture(t) {
  const track = { enabled: true }
  const pipe = { track, drains: 0, write: t.mock.fn(), clear: t.mock.fn(), close: t.mock.fn() }
  const sender = { replaceTrack: t.mock.fn(async () => {}) }
  return { pipe, sender }
}

test('app sound diagnostics distinguish quiet, stale, active and stopped audio', async (t) => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  t.mock.method(Date, 'now', () => now)
  const { pipe, sender } = audioFixture(t)
  pipe.write.mock.mockImplementation((bytes) => bytes[0] !== 0)
  const audio = appSoundSender(sender, async () => pipe)
  assert.equal(audio.diagnostics(), undefined)
  await audio.set(1, true)
  assert.equal(audio.diagnostics().sound, 'no recent samples')
  now = 110
  audio.write(1, [1], 0)
  assert.equal(pipe.write.mock.callCount(), 0)
  assert.deepEqual(audio.diagnostics(), { sound: 'no recent samples', late: 1, drains: 0 })
  audio.write(1, [0], 100)
  assert.equal(audio.diagnostics().sound, 'quiet')
  audio.write(1, [1], 100)
  assert.equal(audio.diagnostics().sound, 'detected')
  now += 3000
  assert.equal(audio.diagnostics().sound, 'no recent samples')
  await audio.set(2, false)
  assert.equal(audio.diagnostics(), undefined)
  await audio.set(3, true)
  assert.deepEqual(audio.diagnostics(), { sound: 'no recent samples', late: 0, drains: 0 })
  audio.close()
  assert.equal(audio.diagnostics(), undefined)
})

test('sound switches keep one clock, discard queued audio and reject stale packets', async (t) => {
  const { pipe, sender } = audioFixture(t)
  const audio = appSoundSender(sender, async () => pipe)
  assert.equal(sender.replaceTrack.mock.callCount(), 0)
  assert.equal(await audio.set(1, true, true), true)
  audio.write(1, 'first')
  assert.equal(await audio.set(2, false), false)
  assert.equal(pipe.track.enabled, false)
  assert.deepEqual(
    pipe.clear.mock.calls.map((c) => c.arguments[0]),
    [true, false],
  )
  audio.write(2, 'disabled')
  assert.equal(await audio.set(1, true), false)
  assert.equal(await audio.set(3, true, true), true)
  assert.equal(pipe.track.enabled, true)
  audio.write(1, 'late')
  audio.write(3, 'second')
  assert.equal(await audio.set(4, true), true)
  assert.deepEqual(
    pipe.clear.mock.calls.map((c) => c.arguments[0]),
    [true, false, true, false],
  )
  audio.write(3, 'previous source')
  audio.close()
  audio.write(4, 'ended')
  assert.equal(await audio.set(5, true), false)
  assert.deepEqual(
    pipe.write.mock.calls.map((c) => c.arguments[0]),
    ['first', 'second'],
  )
  assert.equal(sender.replaceTrack.mock.callCount(), 1)
  assert.equal(pipe.close.mock.callCount(), 1)
})

test('stopping while audio starts cannot reactivate capture', async (t) => {
  for (const duringAttach of [false, true]) {
    const { pipe, sender } = audioFixture(t)
    const pending = Promise.withResolvers()
    if (duringAttach) sender.replaceTrack = () => pending.promise
    const audio = appSoundSender(sender, async () => (duringAttach ? pipe : pending.promise))
    const starting = audio.set(1, true)
    await Promise.resolve()
    await audio.set(2, false)
    pending.resolve(pipe)
    assert.equal(await starting, false)
    assert.equal(pipe.close.mock.callCount(), 1)
    if (!duringAttach) assert.equal(sender.replaceTrack.mock.callCount(), 0)
  }
})

test('a failed audio attachment disposes of its graph and permits a fresh attempt', async (t) => {
  const { pipe, sender } = audioFixture(t)
  const next = audioFixture(t).pipe
  const attempts = [pipe, next]
  sender.replaceTrack.mock.mockImplementationOnce(async () => {
    throw Error('Unavailable')
  })
  const audio = appSoundSender(sender, async () => attempts.shift())
  await assert.rejects(audio.set(1, true), /Unavailable/)
  assert.equal(pipe.close.mock.callCount(), 1)
  assert.equal(await audio.set(2, true), true)
  audio.close()
  assert.equal(next.close.mock.callCount(), 1)
})
test('app capture never escalates to system capture on unknown or stale input', () => {
  for (const value of [undefined, true, 'all', 'app', {}, 'local'])
    assert.equal(audioMode(value), 'local')
  for (const value of ['application', 'system', 'move']) assert.equal(audioMode(value), value)
})
test('split native audio joins on stereo boundaries and slow renderers skip stale PCM', () => {
  const packets = new AudioPackets()
  const sent = []
  const send = (x) => sent.push(x)
  const chunk = (n) => Buffer.alloc(3840, n)
  packets.push(chunk(1).subarray(0, 13), send)
  assert.equal(sent.length, 0)
  packets.push(Buffer.concat([chunk(1).subarray(13), chunk(2)]), send)
  assert.deepEqual(sent, [chunk(1), chunk(2)])
  packets.push(Buffer.concat([3, 4, 5, 6].map(chunk)), send)
  packets.push(chunk(7), send)
  assert.deepEqual(sent, [1, 2, 3, 4, 5, 6].map(chunk))
  packets.ack()
  packets.push(Buffer.concat([chunk(8), chunk(9)]), send)
  assert.deepEqual(sent, [1, 2, 3, 4, 5, 6, 9].map(chunk))
})

test('a tab accepts a 340 ms batch before the first ack and still bounds pending packets', () => {
  const packets = new AudioPackets('tab')
  const sent = []
  const push = (n) => packets.push(Buffer.alloc(3840, n), (data) => sent.push(data[0]))
  for (let n = 1; n <= TAB_PACKET_LIMIT + 1; n++) push(n)
  assert.ok(sent.length >= 17 && sent.length <= 22)
  assert.deepEqual(
    sent,
    Array.from({ length: TAB_PACKET_LIMIT }, (_, i) => i + 1),
  )
  packets.ack()
  push(42)
  assert.equal(sent.at(-1), 42)
})

test('only active tab packets still inside the playout delay can catch up', async (t) => {
  t.mock.method(Date, 'now', () => 1000)
  const { pipe, sender } = audioFixture(t)
  const audio = appSoundSender(sender, async () => pipe)
  await audio.set(1, true, true)
  audio.write(1, 'caught up', 660)
  audio.write(1, 'stale', 1000 - TAB_DELAY_MS - 1)
  assert.equal(audio.diagnostics().late, 1)
  await audio.set(2, true)
  audio.write(1, 'previous tab', 999)
  audio.write(2, 'late app', 660)
  audio.write(2, 'current app', 990)
  assert.deepEqual(
    pipe.write.mock.calls.map((c) => c.arguments[0]),
    ['caught up', 'current app'],
  )
  audio.close()
})
