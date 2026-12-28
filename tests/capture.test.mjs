import test from 'node:test'
import assert from 'node:assert/strict'
import { captureRecovery } from '../ui/capture.ts'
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
