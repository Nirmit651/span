import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioPackets, audioMode } from '../src/audio.ts'
test('app capture never escalates to system capture on unknown or stale input', () => {
  for (const value of [undefined, true, 'all', 'app', {}, 'local'])
    assert.equal(audioMode(value), 'local')
  for (const value of ['application', 'system']) assert.equal(audioMode(value), value)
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
  packets.push(chunk(3), send)
  assert.equal(sent.length, 2)
  packets.ack()
  packets.push(Buffer.concat([chunk(4), chunk(5)]), send)
  assert.deepEqual(sent, [chunk(1), chunk(2), chunk(5)])
})
