// Replay measured arrivals with simulated timer intervals and no OS input.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DesktopPointer } from '../src/pointer.ts'

const trace = process.argv[2] ?? 'dist/check-motion.json'
const { sent, received } = JSON.parse(readFileSync(trace === '-' ? 0 : trace))
assert.ok(sent.length > 1 && sent.length === received.length)
for (const times of [sent, received]) {
  assert.ok(
    times.every((t, i) => Number.isFinite(t) && t >= 0 && t <= 120000 && (!i || t >= times[i - 1])),
  )
}
// Compare corresponding gaps before sorting. The two clocks have different origins.
const gaps = (times) => times.slice(1).map((t, i) => t - times[i])
const send = gaps(sent)
const arrival = gaps(received)
const excess = arrival.map((gap, i) => gap - send[i])
for (const [name, values] of Object.entries({ send, arrival, excess })) {
  values.sort((a, b) => a - b)
  console.log(
    name,
    'gap ms p95/max',
    values[Math.floor((values.length - 1) * 0.95)].toFixed(1),
    values.at(-1).toFixed(1),
    'over 20 ms',
    values.filter((gap) => gap > 20).length,
    'of',
    values.length,
  )
}
const screen = { width: 2560, height: 1440 }
for (const speed of [0.15, 1.5, 'circle', 'lag']) {
  for (const mode of ['legacy', 'timed', 'mac']) {
    const timed = mode !== 'legacy'
    const tickMs = mode === 'mac' ? 2.375 : 4.45
    let now = 0,
      next = Infinity,
      frame = 0,
      run,
      x = 0,
      last = 0,
      target = 0
    const jumps = [],
      errors = []
    // Encode elapsed source time as a linear path, one pixel per millisecond.
    // Both traces start at zero. The initial propagation delay is unknown.
    const lag = speed === 'lag'
    const width = lag ? Math.max(1, sent.at(-1)) : screen.width
    const circle = speed === 'circle'
    let lastMove = 0,
      maxGap = 0
    const pointer = new DesktopPointer(
      { x: circle ? 0.5 + 500 / screen.width : 0, y: 0.5 },
      { ...screen, width },
      (p) => {
        x = p.x * width
        if (lag) errors.push(now - x)
        if (circle) {
          const radius = Math.hypot(x - screen.width / 2, (p.y - 0.5) * screen.height)
          errors.push(Math.abs(radius - 500))
          maxGap = Math.max(maxGap, now - lastMove)
          lastMove = now
        }
      },
      (tick) => {
        run = tick
        next = now + tickMs
        return () => {
          next = Infinity
        }
      },
      mode === 'mac' ? 2 : 4,
    )
    function advance(at) {
      while (Math.min(next, frame) <= at) {
        if (next < frame) {
          now = next
          next += tickMs
          run(timed ? tickMs : undefined)
        } else {
          jumps.push(Math.abs(x - last))
          last = x
          frame += 1000 / 120
        }
      }
      now = at
    }
    for (let i = 0; i < sent.length; i++) {
      advance(received[i])
      const angle = (sent[i] * Math.PI) / 400
      target = lag
        ? sent[i]
        : circle
          ? 1280 + 500 * Math.cos(angle)
          : 1280 - Math.abs(((sent[i] * speed) % 2560) - 1280)
      pointer.move({
        x: target / width,
        y: circle ? 0.5 + (500 * Math.sin(angle)) / screen.height : 0.5,
        interval: timed && i ? sent[i] - sent[i - 1] : undefined,
      })
    }
    advance(now + 200)
    assert.ok(Math.abs(x - target) < 1e-6)
    if (lag) {
      errors.sort((a, b) => a - b)
      console.log(
        'Relative lag',
        mode,
        'ms p50/p95',
        ...[0.5, 0.95].map((p) => errors[Math.floor((errors.length - 1) * p)].toFixed(1)),
      )
      continue
    }
    if (circle) {
      errors.sort((a, b) => a - b)
      console.log(
        '500 px circle',
        mode,
        'radial error px p99/max',
        errors[Math.floor((errors.length - 1) * 0.99)].toFixed(1),
        errors.at(-1).toFixed(1),
        'longest output gap ms',
        maxGap.toFixed(1),
      )
      continue
    }
    jumps.sort((a, b) => a - b)
    console.log(
      speed * 1000,
      'px/s',
      mode,
      '120 Hz simulated step px p99/max',
      jumps[Math.floor((jumps.length - 1) * 0.99)].toFixed(1),
      jumps.at(-1).toFixed(1),
    )
  }
}
