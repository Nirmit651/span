import test from 'node:test'
import assert from 'node:assert/strict'
import { MediaRecovery } from '../src/recovery.ts'
test('viewer suspends input until a connected frame, and never replays stale recovery', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const r = new MediaRecovery(
    (v) => events.push(v),
    () => events.push('stop'),
  )
  r.change('disconnected', true)
  r.frame()
  t.mock.timers.tick(3000)
  r.change('connected', true)
  assert.deepEqual(events, [true])
  r.frame()
  t.mock.timers.tick(4100)
  assert.deepEqual(events, [true, false])
  r.change('disconnected', true)
  t.mock.timers.tick(3500)
  r.change('disconnected', true)
  r.change('connected', true)
  t.mock.timers.tick(500)
  r.frame()
  r.change('failed', true)
  assert.deepEqual(events, [true, false, true, 'stop'])
})
test('sender resumes on connection, failed connections close now, manual teardown cancels timers', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const create = () =>
    new MediaRecovery(
      (v) => events.push(v),
      () => events.push('stop'),
    )
  const r = create()
  r.change('disconnected', false)
  r.change('connected', false)
  r.change('failed', false)
  assert.deepEqual(events, [true, false, 'stop'])
  const s = create()
  s.change('disconnected', true)
  s.close()
  t.mock.timers.tick(6000)
  assert.deepEqual(events, [true, false, 'stop', true])
})
test('sender-only interruptions also require a later frame even if viewer remains connected', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const r = new MediaRecovery(
    (v) => events.push(v),
    () => events.push('stop'),
  )
  r.change('connected', true)
  r.senderInterrupted(true)
  r.frame()
  r.senderInterrupted(false)
  assert.deepEqual(events, [true])
  r.frame()
  t.mock.timers.tick(5000)
  assert.deepEqual(events, [true, false])
})

test('a minimized viewer can wait indefinitely and ignores pictures queued before restore', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const r = new MediaRecovery(
    (v) => events.push(v),
    () => events.push('stop'),
  )
  r.change('connected', true)
  r.visibility(true)
  r.frame()
  t.mock.timers.tick(60000)
  r.visibility(false)
  r.frame(performance.now() - 100)
  assert.deepEqual(events, [true])
  r.frame()
  assert.deepEqual(events, [true, false])
  r.visibility(true)
  r.senderInterrupted(true)
  t.mock.timers.tick(2000)
  r.senderInterrupted(false)
  t.mock.timers.tick(60000)
  r.visibility(false)
  t.mock.timers.tick(4000)
  assert.deepEqual(events, [true, false, true, 'stop'])
})
test('network failure while minimized still expires and closing cancels recovery', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const close of [true, false]) {
    const events = []
    const r = new MediaRecovery(
      (v) => events.push(v),
      () => events.push('stop'),
    )
    r.change('connected', true)
    r.visibility(true)
    r.change('disconnected', true)
    if (close) r.close()
    t.mock.timers.tick(4100)
    r.visibility(false)
    r.frame()
    assert.deepEqual(events, close ? [true] : [true, 'stop'])
  }
})
