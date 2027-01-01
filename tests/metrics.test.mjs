import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  playoutReserve,
  playoutTimes,
  presentationTimes,
  stripePosition,
  TAB_DELAY_MS,
} from '../src/playout.ts'

test('tab playback aligns the picture in small steps and releases the delay on input', () => {
  const video = { track: { kind: 'video' }, jitterBufferTarget: null }
  const audio = { track: { kind: 'audio' }, jitterBufferTarget: null }
  const reserve = playoutReserve({ getReceivers: () => [video, audio] })
  for (let i = 1; i <= 24; i++) {
    reserve.tabFrame()
    assert.equal(video.jitterBufferTarget, Math.min(TAB_DELAY_MS, i * 20))
  }
  assert.equal(video.jitterBufferTarget, TAB_DELAY_MS)
  assert.equal(audio.jitterBufferTarget, null)
  assert.equal(reserve.followSound(60, 40, TAB_DELAY_MS), 400)
  reserve.reset()
  assert.equal(video.jitterBufferTarget, null)
})

test('sustained jitter during motion builds a bounded, reversible audio and video reserve', () => {
  const audio = { jitterBufferTarget: null }
  const video = { jitterBufferTarget: null }
  const older = {}
  const reserve = playoutReserve({ getReceivers: () => [audio, video, older] })
  for (let i = 0; i < 20; i++) assert.equal(reserve.sample(1, 50), 0)
  assert.equal(reserve.sample(24, 23), 0)
  assert.equal(reserve.sample(24, 2), 0)
  assert.equal(reserve.sample(24, 21), 0)
  assert.equal(reserve.sample(24, 20), 50)
  for (let i = 0; i < 15; i++) reserve.sample(15, 15)
  assert.equal(audio.jitterBufferTarget, 150)
  assert.equal(video.jitterBufferTarget, 150)
  assert.deepEqual(older, {})
  for (let i = 0; i < 8; i++) assert.equal(reserve.sample(24, 1), 150)
  for (const delay of [125, 100, 75, 50, 25, 0]) assert.equal(reserve.sample(24, 1), delay)
  assert.equal(reserve.sample(24, 1), 0)
  assert.equal(video.jitterBufferTarget, null)
  reserve.sample(24, 23)
  reserve.sample(24, 31)
  reserve.reset()
  assert.equal(audio.jitterBufferTarget, null)
  assert.equal(video.jitterBufferTarget, null)
  assert.equal(reserve.sample(24, 15), 0)
})

test('persistent buffer imbalance in either direction can precede jitter or loss', () => {
  const audio = { track: { kind: 'audio' }, jitterBufferTarget: null }
  const video = { track: { kind: 'video' }, jitterBufferTarget: null }
  const reserve = playoutReserve({ getReceivers: () => [audio, video] })
  for (const delta of [-180, 210]) {
    const sample = (difference, fps = 30) => reserve.sample(fps, 4, 0, 0, 220 + difference, 220)
    assert.equal(sample(delta, 1), 0)
    assert.equal(sample(delta), 0)
    assert.equal(sample(undefined), 0)
    assert.equal(sample(delta), 0)
    assert.equal(sample(119), 0)
    assert.equal(sample(delta), 0)
    reserve.reset()
    assert.equal(sample(-delta), 0)
    assert.equal(sample(delta), 0)
    assert.equal(sample(delta), 50)
    for (let i = 0; i < 30; i++) sample(delta)
    assert.equal(video.jitterBufferTarget, delta < 0 ? 200 : 150)
    assert.equal(audio.jitterBufferTarget, delta < 0 ? 150 : 400)
    for (let i = 0; i < 32; i++) sample(15)
    assert.equal(video.jitterBufferTarget, null)
    assert.equal(audio.jitterBufferTarget, null)
    reserve.reset()
    assert.equal(audio.jitterBufferTarget, null)
    assert.equal(video.jitterBufferTarget, null)
  }
})

test('a brief audio backlog cannot hold the picture indefinitely and a late picture has an independent audio target', () => {
  const reserve = playoutReserve({ getReceivers: () => [] })
  for (let n = 0; n < 15; n++) reserve.sample(30, 5, 0, 0, 100, 690)
  assert.equal(reserve.videoTarget, 250)
  assert.equal(reserve.audioTarget, 150)
  for (let n = 0; n < 15; n++) reserve.sample(30, 5, 0, 0, 925, 395)
  assert.equal(reserve.videoTarget, 150)
  assert.equal(reserve.audioTarget, 600)
  reserve.reset()
  assert.equal(reserve.videoTarget + reserve.audioTarget, 0)
})

test('independent PCM timing follows the audio queue without feeding back another audio delay', () => {
  const reserve = playoutReserve({ getReceivers: () => [] })
  const play = (audio, lead, fps = 24) => reserve.sample(fps, 3, 0, 0, 30, audio, lead)
  for (let i = 0; i < 12; i++) play(70, 128)
  assert.equal(reserve.videoTarget, 200)
  assert.equal(reserve.audioTarget, 0)
  assert.equal(play(70, 80), 175)
  assert.equal(play(70, 80), 150)
  for (let i = 0; i < 12; i++) play(650, 128)
  assert.equal(reserve.videoTarget, 400)
  assert.equal(reserve.audioTarget, 0)
  for (let i = 0; i < 16; i++) play(NaN, 128)
  assert.equal(reserve.videoTarget, 0)
  assert.equal(play(70, 128, 2), 0)
  assert.equal(play(70, 128), 50)
  reserve.reset()
  assert.equal(reserve.videoTarget, 0)
})

test('full rate follows independent sound without holding audio or carrying over a jitter reserve', () => {
  const video = { track: { kind: 'video' }, jitterBufferTarget: null }
  const audio = { track: { kind: 'audio' }, jitterBufferTarget: null }
  const reserve = playoutReserve({ getReceivers: () => [audio, video] })
  for (let i = 0; i < 6; i++) reserve.sample(30, 18)
  assert.equal(audio.jitterBufferTarget, 150)
  assert.equal(reserve.followSound(60, 48, 80), 125)
  assert.equal(audio.jitterBufferTarget, null)
  assert.equal(video.jitterBufferTarget, 125)
  assert.equal(reserve.followSound(60, 48, 128), 175)
  assert.equal(reserve.followSound(4, 48, 128), 150)
  reserve.reset()
  assert.equal(video.jitterBufferTarget, null)
  assert.equal(reserve.followSound(60, NaN, 128), 0)
  assert.equal(reserve.followSound(60, 50, 0), 0)
  assert.equal(reserve.sample(30, 2), 0)
})

test('a real interruption keeps a moving viewer buffered across quiet stretches only', () => {
  const track = { jitterBufferTarget: null }
  const reserve = playoutReserve({ getReceivers: () => [track] })
  for (const [gaps, frozen] of [
    [2, 100],
    [1, 500],
  ]) {
    reserve.reset()
    assert.equal(reserve.sample(24, 16, 1, 100), 0)
    assert.equal(reserve.sample(24, 15, 1, 100), 50)
    reserve.sample(24, 3, gaps, frozen)
    for (let i = 0; i < 10; i++) reserve.sample(24, 3, gaps, frozen)
    assert.equal(track.jitterBufferTarget, 350)
    for (let i = 0; i < 80; i++) reserve.sample(24, 3, gaps, frozen)
    assert.equal(track.jitterBufferTarget, 150)
    for (let i = 0; i < 30; i++) reserve.sample(24, 3, gaps, frozen)
    assert.equal(track.jitterBufferTarget, null)
  }
  reserve.sample(24, 15, 1, 100)
  reserve.sample(24, 15, 2, 400)
  for (let i = 0; i < 15; i++) reserve.sample(0, 0, 2, 400)
  assert.equal(track.jitterBufferTarget, null)
})

test('stripe motion survives clipped 10-bit colors and ignores solid frames and noise', () => {
  const row = (x, width, background, stripe) => {
    const pixels = new Uint8ClampedArray(400)
    for (let i = 0; i < 100; i++) pixels.set(i >= x && i < x + width ? stripe : background, 4 * i)
    return stripePosition(pixels)
  }
  const cyan = [0, 255, 253],
    pale = [146, 255, 255]
  for (const x of [37, 15, 13, 34, 59, 74]) {
    assert.equal(row(x, 11, cyan, pale), x)
    assert.equal(row(x, 11, [11, 131, 118], [68, 226, 133]), x)
  }
  assert.equal(row(45, 1, cyan, pale), -1)
  assert.equal(row(0, 100, cyan, pale), -1)
  assert.equal(row(0, 0, cyan, pale), -1)
  assert.equal(row(10, 11, [0, 0, 0], pale), -1)
  assert.equal(row(95, 5, [23, 55, 46], [142, 255, 129]), 95)
})

test('measure real frame gaps separately from skipped renderer callbacks', () => {
  const { stats, observe } = presentationTimes()
  observe({ presentationTime: 600, presentedFrames: 1 })
  observe({ presentationTime: 1800, presentedFrames: 31 })
  assert.deepEqual(stats, {
    firstFrameMs: 600,
    longestGapMs: 40,
    callbackGapMs: 1200,
    presented: 31,
  })
  observe({ presentationTime: 2950, presentedFrames: 32 })
  assert.equal(stats.longestGapMs, 1150)
  assert.equal(stats.callbackGapMs, 1200)
})

test('pointer replay distinguishes sender pauses, arrival bursts and excess over 20 ms', () => {
  const result = spawnSync(process.execPath, ['scripts/replay-pointer.mjs', '-'], {
    encoding: 'utf8',
    input: JSON.stringify({ sent: [0, 40, 48, 56, 64], received: [0, 40, 69, 69, 97] }),
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.split(/\r?\n/).slice(0, 3), [
    'send gap ms p95/max 8.0 40.0 over 20 ms 1 of 4',
    'arrival gap ms p95/max 29.0 40.0 over 20 ms 3 of 4',
    'excess gap ms p95/max 20.0 21.0 over 20 ms 1 of 4',
  ])
})

test('benchmark retains signed startup offsets while excluding video warm-up and sensitive setup', () => {
  const rows = Array.from({ length: 65 }, (_, i) =>
    JSON.stringify({
      frames: 100 + i,
      pattern: i,
      response: 0,
      fps: i < 5 ? 1 : 60,
      size: '1920×1080',
      codec: 'video/H264',
      dropped: 2,
      videoBufferMs: i < 5 ? 500 : 40,
      decodeMs: 1.4,
      videoJitterMs: i < 5 ? 150 : 2.1,
      freezes: i < 60 ? 0 : 1,
      frozenMs: i < 60 ? 0 : 480,
    }),
  )
  const input = [
    'Public test fingerprint sample',
    ...rows,
    ...[-470, -10, 20, 30, 55].map(
      (n, i) => 'Decoded marker ' + (i + 1) + ' audio minus video (ms) ' + n,
    ),
    'Observed marker 1 audio minus flash (ms) -25',
    'Observed marker 2 audio minus flash (ms) 61',
  ].join('\r\n')
  const result = spawnSync(process.execPath, ['scripts/metrics.mjs'], { input, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.ok(!result.stdout.includes('fingerprint'))
  const { summary, cumulativeDrops, cumulativeFreezes, cumulativeFrozenMs } = JSON.parse(
    result.stdout,
  )
  assert.equal(cumulativeFreezes, 1)
  assert.equal(cumulativeFrozenMs, 480)
  assert.equal(cumulativeDrops, 2)
  assert.deepEqual(summary.videoBufferMs, { n: 60, median: 40, p95: 40 })
  assert.equal(summary.decodeMs.median, 1.4)
  assert.equal(summary.videoJitterMs.p95, 2.1)
  assert.ok(!('audioJitterMs' in summary))
  assert.ok(!('audioBufferMs' in summary))
  assert.deepEqual(summary.fps, { n: 60, median: 60, p95: 60 })
  assert.equal(summary.audioMinusObservedFlashMs.first, -25)
  assert.equal(summary.audioMinusObservedFlashMs.absoluteP95, 61)
  assert.deepEqual(summary.audioMinusVideoMs, {
    n: 5,
    median: 20,
    p95: 55,
    first: -470,
    last: 55,
    min: -470,
    max: 55,
    absoluteP95: 470,
  })
})

test('playout samples exclude stale, missing and restarted WebRTC counters', () => {
  const report = playoutTimes()
  const a = {
    id: 'a',
    jitterBufferEmittedCount: 30,
    jitterBufferDelay: 9,
    jitterBufferMinimumDelay: 1,
    jitterBufferTargetDelay: 2,
    framesDecoded: 28,
    totalDecodeTime: 0.1,
  }
  const b = {
    id: 'a',
    jitterBufferEmittedCount: 90,
    jitterBufferDelay: 15,
    jitterBufferMinimumDelay: 2.2,
    jitterBufferTargetDelay: 5,
    framesDecoded: 78,
    totalDecodeTime: 0.175,
  }
  assert.deepEqual(report(a), {})
  assert.deepEqual(report(b), { buffer: 100, minimum: 20, target: 50, decode: 1.5 })
  assert.equal(report(b).buffer, undefined)
  assert.equal(report(a).decode, undefined)
  assert.deepEqual(report({ ...b, id: 'b' }), {})
  const audio = playoutTimes()
  audio({ id: 'audio', jitterBufferEmittedCount: 0, jitterBufferDelay: 0 })
  const r = audio({ id: 'audio', jitterBufferEmittedCount: 48000, jitterBufferDelay: 480 })
  assert.equal(r.buffer, 10)
  assert.equal(r.decode, undefined)
})
