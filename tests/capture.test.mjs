import test from 'node:test'
import assert from 'node:assert/strict'
import {
  captureLimits,
  captureRate,
  captureRecovery,
  captureSizing,
  startupScale,
} from '../ui/capture.ts'
import { videoRate } from '../src/capacity.ts'

test('startup caps both capture and encoding, then restores the current budget', () => {
  assert.equal(startupScale({}), 1)
  assert.equal(startupScale({ width: 1280, height: 720 }), 1)
  assert.equal(startupScale({ width: 1920, height: 1080 }), 3)
  assert.equal(startupScale({ width: 1080, height: 1920 }), 3)
  assert.equal(startupScale({ width: 3840, height: 2160 }), 6)
  for (const [target, initial] of [
    [60, 30],
    [40, 30],
    [24, 24],
    [15, 15],
  ]) {
    assert.equal(captureRate(target, true), initial)
    assert.ok(captureLimits(initial).width.max <= 1920)
    assert.equal(captureRate(target, false), target)
  }
})
test('large groups reduce capture work and returning windows restores full detail', () => {
  const limits = (n, busy = false) => {
    const c = captureLimits(videoRate(n, busy))
    return [c.width.max, c.height.max, c.frameRate.max]
  }
  const full = [4096, 2160, 60]
  const compact = [1920, 1080, 30]
  assert.deepEqual(
    [1, 3, 4, 5, 3, 2].map((n) => limits(n)),
    [full, full, compact, compact, full, full],
  )
  assert.deepEqual(limits(2, true), compact)
  assert.deepEqual(limits(5, true), [1280, 720, 15])
  assert.deepEqual(limits(3, true), [1280, 720, 20])
  assert.deepEqual(limits(1, true), full)
  assert.deepEqual(captureLimits(60, true).frameRate, { ideal: 60, max: 60 })
})
test('a short cooldown cuts encoder fps without restarting the HD capture clock', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let changes = 0
  const sizing = captureSizing(() => changes++)
  const limits = (rate) => captureLimits(rate, false, sizing.keepHD)
  sizing.change(24, 15)
  assert.equal(captureRate(15, false), 15)
  assert.deepEqual(limits(15), captureLimits(24))
  t.mock.timers.tick(23500)
  assert.equal(limits(15).width.max, 1920)
  sizing.change(15, 24)
  t.mock.timers.tick(2500)
  assert.equal(changes, 0)
  sizing.change(30, 15)
  t.mock.timers.tick(20000)
  sizing.change(15, 20)
  assert.deepEqual(limits(20), captureLimits(30))
  t.mock.timers.tick(5000)
  assert.equal(changes, 1)
  assert.equal(limits(20).width.max, 1280)
  assert.equal(limits(20).frameRate.max, 20)
  sizing.change(60, 20)
  assert.equal(limits(20).width.max, 1280)
})
function setup() {
  function track() {
    return {
      onended() {},
      stop() {
        this.stopped = true
      },
    }
  }
  const old = track(),
    next = track(),
    audio = track()
  const tracks = new Set([old, audio])
  const sender = {
    track: old,
    async replaceTrack(t) {
      this.track = t
    },
  }
  const stream = {
    getTracks: () => [...tracks],
    getVideoTracks: () => [...tracks].filter((t) => t !== audio),
    removeTrack: (t) => tracks.delete(t),
    addTrack: (t) => tracks.add(t),
  }
  const capture = captureRecovery(sender, stream, async () => ({ getVideoTracks: () => [next] }))
  return { old, next, audio, tracks, sender, capture }
}
test('reacquiring a Mac window preserves audio and respects a minimized viewer', async () => {
  for (const paused of [true, false]) {
    const { old, next, audio, tracks, sender, capture } = setup()
    if (paused) await capture.pause(true)
    const end = old.onended
    assert.equal(await capture.refresh(), true)
    assert.equal(old.stopped, true)
    assert.equal(next.onended, end)
    assert.deepEqual([...tracks], [audio, next])
    assert.equal(audio.stopped, undefined)
    assert.equal(sender.track, paused ? null : next)
    await capture.pause(false)
    assert.equal(sender.track, next)
  }
})
test('changing Spaces again during recovery discards late capture', async () => {
  const { old, next, sender, capture } = setup()
  const pending = capture.refresh()
  capture.cancel()
  assert.equal(await pending, false)
  assert.equal(sender.track, old)
  assert.equal(next.stopped, true)
  assert.equal(old.stopped, undefined)
})
test('restoring the viewer during video replacement cannot reattach the retired track', async () => {
  const { old, next, sender, capture } = setup()
  const started = Promise.withResolvers()
  const done = Promise.withResolvers()
  sender.replaceTrack = async (track) => {
    sender.track = track
    if (track === next) {
      started.resolve()
      await done.promise
    }
  }
  const refreshing = capture.refresh()
  await started.promise
  await capture.pause(true)
  await capture.pause(false)
  done.resolve()
  assert.equal(await refreshing, true)
  assert.equal(old.stopped, true)
  assert.equal(sender.track, next)
})
