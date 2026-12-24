import test from 'node:test'
import assert from 'node:assert/strict'
import { DesktopPointer } from '../src/pointer.ts'
import { desktopStep } from '../src/layout.ts'

const mac = { width: 1512, height: 982 }
const pc = { width: 2560, height: 1440 }
const start = { x: 0, y: 0.5 }

test('a coalesced Mac swipe and fractional return leave no drift on Windows', () => {
  let p = { x: 0.5, y: 0.5 }
  for (let i = 0; i < 30; i++) {
    p = desktopStep(p, 6, -3, mac, 'right').move
    for (let j = 0; j < 24; j++) p = desktopStep(p, -0.25, 0.125, mac, 'right').move
    assert.ok(Math.abs(p.x - 0.5) * pc.width < 1e-6)
    assert.ok(Math.abs(p.y - 0.5) * pc.height < 1e-6)
  }
  assert.equal(desktopStep(start, 756, 0, mac, 'right').move.x, 0.5)
})

function receiver(t) {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const pixels = []
  const pointer = new DesktopPointer(start, pc, ({ x }) => pixels.push(Math.round(x * pc.width)))
  return { pixels, pointer, move: (px) => pointer.move({ x: px / pc.width, y: start.y }) }
}

test('a burst of delayed positions takes a bounded path to the newest destination', (t) => {
  const { pixels, move } = receiver(t)
  for (let i = 1; i <= 8; i++) move(40 * i)
  assert.deepEqual(pixels, [])
  t.mock.timers.tick(16)
  assert.deepEqual(pixels, [80, 160, 240, 320])
  move(321)
  assert.equal(pixels.at(-1), 321)
  t.mock.timers.tick(100)
  assert.equal(pixels.length, 5)
})

test('continuous motion advances on schedule, reverses immediately and never overshoots', (t) => {
  const { pixels, move } = receiver(t)
  for (let i = 1; i <= 100; i++) {
    move(i * 20)
    t.mock.timers.tick(4)
    assert.equal(pixels.length, i)
    assert.ok(pixels.at(-1) > (pixels.at(-2) ?? 0) && pixels.at(-1) <= i * 20)
  }
  move(100)
  t.mock.timers.tick(4)
  assert.ok(pixels.at(-1) < pixels.at(-2))
  t.mock.timers.tick(12)
  assert.equal(pixels.at(-1), 100)
})

test('a click flushes once, while disconnect drops in-flight motion', (t) => {
  const { pixels, pointer, move } = receiver(t)
  move(800)
  t.mock.timers.tick(4)
  pointer.flush()
  pointer.flush()
  assert.deepEqual(pixels, [200, 800])
  move(1600)
  pointer.cancel()
  t.mock.timers.tick(100)
  assert.deepEqual(pixels, [200, 800])
})

test('a 96 ms wireless burst is paced at most twice as fast as the sweep', (t) => {
  const { pixels, pointer } = receiver(t)
  for (let i = 1; i <= 12; i++) pointer.move({ x: (12 * i) / pc.width, y: 0.5, interval: 8 })
  assert.equal(pixels.length, 0)
  t.mock.timers.tick(80)
  assert.equal(pixels.at(-1), 144)
  for (let i = 0; i < pixels.length; i++) {
    const step = pixels[i] - (pixels[i - 1] ?? 0)
    assert.ok(step > 0 && step <= 12)
  }
})

test('timing metadata cannot delay release, replay motion or build an unbounded queue', (t) => {
  const { pixels, pointer } = receiver(t)
  for (const interval of [NaN, Infinity, -2, 1e9, 32, '8', {}, null]) {
    pointer.move({ x: 0.5, y: 0.5, interval })
    pointer.cancel()
  }
  t.mock.timers.tick(100)
  assert.deepEqual(pixels, [])
  for (let i = 1; i <= 500; i++) pointer.move({ x: i / 1000, y: 0.5, interval: 8 })
  t.mock.timers.tick(80)
  assert.equal(pixels.at(-1), 1280)
  pointer.move({ x: 0.9, y: 0.5, interval: 16 })
  pointer.flush()
  assert.equal(pixels.at(-1), 2304)
})
