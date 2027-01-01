import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { TAB_DELAY_MS } from '../src/playout.ts'
import { tab44100 } from '../ui/tab-44100.ts'
import { dueCaptureBlocks } from '../scripts/capture-clock.ts'

test('a late synthetic clock catches up without sending withheld blocks early', () => {
  const ticks = [
    374, 399, 400, 433, 434, 437, 439, 440, 442, 479, 481, 767, 768, 799, 800, 1599, 1600,
  ]
  assert.deepEqual(
    ticks.map(dueCaptureBlocks),
    [374, 399, 400, 433, 433, 433, 433, 440, 442, 473, 481, 767, 767, 767, 800, 1567, 1600],
  )
  let last = 0
  for (let n = 1; n <= 1600; n++) {
    if (n <= 400 || (n % 40 < 34 && n % 400 <= 367)) last = n
    assert.equal(dueCaptureBlocks(n), last)
  }
})

test('44.1 kHz tab conversion preserves both channels and phase across 20 ms boundaries', () => {
  const samples = new Int16Array(1920)
  const tab = tab44100(samples)
  const left = (t) => 18000 * Math.sin(2 * Math.PI * 443 * t)
  const right = (t) => 9000 * Math.sin(2 * Math.PI * 7031 * t)
  let error = 0
  for (let block = 0; block < 50; block++) {
    for (let i = 0; i < 882; i++) {
      const t = (block * 882 + i) / 44100
      tab.input[2 * i] = Math.round(left(t))
      tab.input[2 * i + 1] = Math.round(right(t))
    }
    tab.convert()
    for (let i = block ? 0 : 35; i < 960; i++) {
      const t = (block * 960 + i) / 48000 - 16 / 44100
      error = Math.max(
        error,
        Math.abs(samples[2 * i] - left(t)),
        Math.abs(samples[2 * i + 1] - right(t)),
      )
    }
  }
  assert.ok(error < 4, 'Peak error in PCM16 units: ' + error)
  const next = tab44100(samples)
  next.convert()
  assert.ok(
    samples.every((v) => !v),
    'filter history leaked into another tab',
  )
  next.input.fill(32767)
  next.convert()
  assert.equal(Math.max(...samples), 32767)
  assert.equal(Math.min(...samples.slice(70)), 32767)
})

// Drive the actual worklet with an independent packet clock, without speakers.
function graph() {
  let node
  const events = []
  runInNewContext(readFileSync(new URL('../ui/pcm.js', import.meta.url), 'utf8'), {
    Math,
    AudioWorkletProcessor: class {
      port = { postMessage: (event) => events.push(event) }
    },
    registerProcessor: (_, Processor) => (node = new Processor()),
  })
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  return {
    events,
    send: (data) => node.port.onmessage({ data }),
    render() {
      left.fill(0)
      right.fill(0)
      assert.equal(node.process([], [[left, right]]), true)
      return [left, right]
    },
  }
}

// A 425 Hz tone flips phase on every 20 ms boundary. A missing packet produces
// a step in at least one channel. Silence shows up as a drop in stereo amplitude.
const tones = [1, -1].map((sign) =>
  Int16Array.from({ length: 1920 }, (_, i) => {
    const angle = (Math.floor(i / 2) * 2 * Math.PI * 425) / 48000
    return Math.round(sign * 16000 * (i % 2 ? Math.sin(angle) : Math.cos(angle)))
  }),
)

for (const [name, interval, burst, tab] of [
  ['four packets arriving together every 240 ms', 960, 4],
  ['five packets arriving together every 240 ms', 960, 5],
  ['a capture clock 0.1% faster', 959.04, 0],
  ['a capture clock 0.1% slower', 960.96, 0],
  ['80 ms tab batches after 45 steady seconds on a fast clock', 959.04, 5, true],
  ['80 ms tab batches after 45 steady seconds on a slow clock', 960.96, 5, true],
  ['a tab batch delayed by another 40 ms at capture', 960, 7, true],
]) {
  test('continuous stereo playback with ' + name, () => {
    const { send, render } = graph()
    if (tab) send('tab')
    let packet = 0,
      lastL = 0,
      lastR = 0,
      peak = 0,
      minimum = 1
    for (let frame = 0; frame < 48000 * 75; frame += 128) {
      while (packet * interval <= frame) {
        const slot = packet % 12
        const batch = tab && frame < 45 * 48000 ? 0 : burst
        if (slot >= 12 - batch && (packet + 11 - slot) * interval > frame) break
        send(tones[packet++ % 2])
      }
      const [l, r] = render()
      for (let i = 0; i < l.length; i++) {
        peak = Math.max(peak, Math.abs(l[i] - lastL), Math.abs(r[i] - lastR))
        if (frame >= 48 * (tab ? TAB_DELAY_MS + 3 : 100))
          minimum = Math.min(minimum, l[i] ** 2 + r[i] ** 2)
        lastL = l[i]
        lastR = r[i]
      }
    }
    assert.ok(peak < 0.04, 'step in the waveform: ' + peak)
    assert.ok(minimum > 0.23, 'hole in continuous sound: ' + minimum)
    // On steady delivery the initial reserve should have shrunk by now.
    if (!burst) {
      for (let i = 0; i < 22; i++) render()
      assert.ok(render().every((channel) => channel.every((v) => !v)))
    }
  })
}

test('tab audio starts at the advertised delay and keeps phase across 320 and 340 ms gaps', () => {
  const { send, render, events } = graph()
  send('tab')
  let n = 0,
    previous = 0,
    first
  for (let frame = 0; frame < 48000 * 6; frame += 128) {
    while (n * 960 <= frame) {
      if ((n >= 50 && frame < 65 * 960) || (n >= 150 && frame < 166 * 960)) break
      send(tones[n++ % 2])
    }
    const [left, right] = render()
    for (let i = 0; i < left.length; i++) {
      const now = frame + i
      if (left[i] || right[i]) first ??= now
      assert.ok(Math.abs(left[i] - previous) < 0.04)
      previous = left[i]
      if (now >= (TAB_DELAY_MS + 3) * 48) assert.ok(left[i] ** 2 + right[i] ** 2 > 0.23)
    }
  }
  assert.equal(first, 48 * TAB_DELAY_MS)
  assert.deepEqual(events, [])
})

test('recurring tab batches leave room for a 170 ms delivery gap', () => {
  const { send, render, events } = graph()
  send('tab')
  let packet = 0
  for (let frame = 0; frame < 48000 * 18; frame += 128) {
    while (packet * 960 <= frame) {
      // The first four seconds are steady. Hold the final four packets
      // of each 400 ms interval, then delay one larger batch at 16 s.
      const slot = packet % 20
      if (packet >= 200 && slot >= 16 && (packet + 19 - slot) * 960 > frame) break
      if (packet >= 792 && packet < 800 && frame < 799 * 960 + 480) break
      send(tones[packet++ % 2])
    }
    const [l, r] = render()
    if (frame >= 48 * (TAB_DELAY_MS + 3))
      assert.ok(
        l.every((v, i) => v * v + r[i] * r[i] > 0.23),
        'audio gap at ' + frame / 48 + ' ms',
      )
  }
  assert.deepEqual(events, [])
})

test('a stop flushes pending sound and a single packet plays and fades to silence', () => {
  const { send, render, events } = graph()
  send(tones[0])
  send(null)
  for (let i = 0; i < 40; i++) assert.ok(render().every((channel) => channel.every((v) => !v)))
  send(new Int16Array(1920))
  send(tones[1])
  const wave = Array.from({ length: 52 }, () => [...render()[0]]).flat()
  assert.ok(Math.max(...wave) > 0.47)
  assert.ok(wave.every((v, i) => Math.abs(v - (wave[i - 1] || 0)) < 0.04))
  assert.ok(wave.slice(-128).every((v) => !v))
  assert.deepEqual(events, ['drained'])
  // A late packet after a drain must not incur the full startup delay again.
  send(tones[0])
  assert.ok(Array.from({ length: 5 }, () => render()[0].some(Boolean)).some(Boolean))
})

test('app sound resumes after silence without splitting a delayed second packet', () => {
  const { send, render, events } = graph()
  send(tones[0])
  for (let i = 0; i < 200; i++) render()
  assert.deepEqual(events, ['drained'])
  // Resume with 20 ms of sound. The next two packets arrive together at 40 ms.
  send(tones[0])
  for (let i = 0; i < 15; i++) render()
  assert.deepEqual(events, ['drained'])
  send(tones[1])
  send(tones[0])
  for (let i = 0; i < 16; i++) {
    const [l, r] = render()
    assert.ok(l.every((v, i) => v * v + r[i] * r[i] > 0.23))
  }
  for (let i = 0; i < 8; i++) render()
  assert.deepEqual(events, ['drained', 'drained'])
})

test('overflow preserves the playable tail instead of discarding the queue', () => {
  const { send, render } = graph()
  for (let i = 1; i <= 9; i++) send(new Int16Array(1920).fill(1000 * i))
  const wave = Array.from({ length: 60 }, () => [...render()[0]]).flat()
  for (let i = 0; i < 8; i++) assert.equal(wave[i * 960 + 480] * 32768, (i + 2) * 1000)
})
test('resumed tab capture withstands batches after a single interruption', () => {
  const { send, render, events } = graph()
  send('tab')
  send(tones[0])
  for (let i = 0; i < 160; i++) render()
  assert.deepEqual(events, ['drained'])
  let packet = 0
  for (let frame = 0; frame < 48000 * 6; frame += 128) {
    // The browser delivers a single block and then the other four at once.
    while ((packet + (packet % 5 ? 4 - (packet % 5) : 0)) * 960 <= frame) send(tones[packet++ % 2])
    const [l, r] = render()
    if (frame >= 48 * (TAB_DELAY_MS + 3))
      assert.ok(
        l.every((v, i) => v * v + r[i] * r[i] > 0.23),
        'resumed tab has another gap at ' + frame,
      )
  }
  assert.deepEqual(events, ['drained'])
})
