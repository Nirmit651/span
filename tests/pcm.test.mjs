import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Drive the actual worklet with an independent packet clock, without speakers.
function graph() {
  let node
  runInNewContext(readFileSync(new URL('../ui/pcm.js', import.meta.url), 'utf8'), {
    Math,
    AudioWorkletProcessor: class {
      port = {}
    },
    registerProcessor: (_, Processor) => (node = new Processor()),
  })
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  return {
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

for (const [name, interval, burst] of [
  ['four packets arriving together every 240 ms', 960, true],
  ['a capture clock 0.1% faster', 959.04, false],
  ['a capture clock 0.1% slower', 960.96, false],
]) {
  test('continuous stereo playback with ' + name, () => {
    const { send, render } = graph()
    let packet = 0,
      lastL = 0,
      lastR = 0,
      peak = 0,
      minimum = 1
    for (let frame = 0; frame < 48000 * 75; frame += 128) {
      while (packet * interval <= frame) {
        const slot = packet % 12
        if (burst && slot >= 8 && (packet + 11 - slot) * interval > frame) break
        send(tones[packet++ % 2])
      }
      const [l, r] = render()
      for (let i = 0; i < l.length; i++) {
        peak = Math.max(peak, Math.abs(l[i] - lastL), Math.abs(r[i] - lastR))
        if (frame >= 4800) minimum = Math.min(minimum, l[i] ** 2 + r[i] ** 2)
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

test('a stop flushes pending sound and a single packet plays and fades to silence', () => {
  const { send, render } = graph()
  send(tones[0])
  send(null)
  for (let i = 0; i < 40; i++) assert.ok(render().every((channel) => channel.every((v) => !v)))
  send(new Int16Array(1920))
  send(tones[1])
  const wave = Array.from({ length: 48 }, () => [...render()[0]]).flat()
  assert.ok(Math.max(...wave) > 0.47)
  assert.ok(wave.every((v, i) => Math.abs(v - (wave[i - 1] || 0)) < 0.04))
  assert.ok(wave.slice(-128).every((v) => !v))
})
