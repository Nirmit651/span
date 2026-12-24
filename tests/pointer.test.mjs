import test from 'node:test'
import assert from 'node:assert/strict'
import { DesktopPointer } from '../src/pointer.ts'
import { desktopStep } from '../src/layout.ts'

const mac = { width: 1512, height: 982 }
const pc = { width: 2560, height: 1440 }
const start = { x: 0, y: 0.5 }

test('small Mac corrections retain fractions and large swipes retain full proportional travel', () => {
  let p = start
  for (let i = 1; i <= 16; i++) {
    p = desktopStep(p, 0.25, 0, mac, 'right', pc).move
    assert.ok(Math.abs(p.x * pc.width - i / 4) < 1e-10)
  }
  assert.equal(desktopStep(start, 756, 0, mac, 'right', pc).move.x, 0.5)
  for (const dx of [0.25, 1, 2, 4, 6, 10, 100]) {
    const forward = desktopStep(start, dx, 0, mac, 'right', pc)
    const reverse = desktopStep(forward.move, -dx, 0, mac, 'right', pc)
    assert.equal(reverse.move.x, 0)
    assert.equal(reverse.returning, false)
  }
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
