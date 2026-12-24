// Reproduce a measured arrival pattern without OS input. The two passes differ
// only in whether the receiver can see the sender's movement intervals.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DesktopPointer } from '../src/pointer.ts'

const { sent, received } = JSON.parse(readFileSync(process.argv[2] ?? 'dist/check-motion.json'))
assert.ok(sent.length > 1 && sent.length === received.length)
for (const times of [sent, received]) {
  assert.ok(
    times.every((t, i) => Number.isFinite(t) && t >= 0 && t <= 120000 && (!i || t >= times[i - 1])),
  )
}
const screen = { width: 2560, height: 1440 }
for (const speed of [0.15, 1.5]) {
  for (const timed of [false, true]) {
    let now = 0,
      next = Infinity,
      frame = 0,
      run,
      x = 0,
      last = 0,
      target = 0
    const jumps = []
    const pointer = new DesktopPointer(
      { x: 0, y: 0.5 },
      screen,
      (p) => {
        x = p.x * screen.width
      },
      (tick) => {
        run = tick
        next = now + 4.45
        return () => {
          next = Infinity
        }
      },
    )
    function advance(at) {
      while (Math.min(next, frame) <= at) {
        if (next < frame) {
          now = next
          next += 4.45
          run()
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
      target = 1280 - Math.abs(((sent[i] * speed) % 2560) - 1280)
      pointer.move({
        x: target / screen.width,
        y: 0.5,
        interval: timed && i ? sent[i] - sent[i - 1] : undefined,
      })
    }
    advance(now + 200)
    assert.ok(Math.abs(x - target) < 1e-6)
    jumps.sort((a, b) => a - b)
    console.log(
      speed * 1000,
      'px/s',
      timed ? 'timed' : 'legacy',
      '120 Hz simulated step px p99/max',
      jumps[Math.floor((jumps.length - 1) * 0.99)].toFixed(1),
      jumps.at(-1).toFixed(1),
    )
  }
}
