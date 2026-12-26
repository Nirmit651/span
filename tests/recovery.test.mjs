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
