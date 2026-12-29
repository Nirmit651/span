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

test('a slow one-pixel Windows correction settles on Mac in 4 ms without losing precision', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const points = []
  const pointer = new DesktopPointer(start, mac, (p) => points.push(p.x), undefined, 2)
  for (let i = 1; i <= 40; i++) {
    pointer.move({ x: i / pc.width, y: 0.5, interval: 24 })
    t.mock.timers.tick(4)
    assert.ok(Math.abs(points.at(-2) - (i - 0.5) / pc.width) < 1e-12)
    assert.equal(points.at(-1), i / pc.width)
    t.mock.timers.tick(20)
    assert.equal(points.length, i * 2)
  }
})

test('isolated two-pixel changes finish within 8 ms on either receiver and never overshoot', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  for (const tick of [2, 4]) {
    const positions = []
    const p = new DesktopPointer(
      start,
      pc,
      ({ x }) => positions.push(x * pc.width),
      undefined,
      tick,
    )
    for (const target of [1.625, 0, 2, 0]) {
      positions.length = 0
      p.move({ x: target / pc.width, y: 0.5, interval: 24 })
      t.mock.timers.tick(8)
      assert.equal(positions.at(-1), target)
      assert.equal(positions.length, 8 / tick)
      assert.ok(positions.every((x) => x >= 0 && x <= 2))
    }
  }
})

test('recurring half-second stalls are distinguished from pauses and irregular jitter', () => {
  function replay(spacings, interval = 8) {
    const p = new DesktopPointer(
      start,
      pc,
      () => {},
      () => () => {},
    )
    let time = 0
    for (const spacing of spacings) {
      time += spacing
      p.move({ ...start, interval: spacing - 92 }, time - 92)
      p.move({ ...start, interval }, time)
    }
    return p.timing.periodic
  }
  assert.equal(replay([524, 524, 521, 530, 523]), true)
  assert.equal(replay([255, 250, 255, 248, 253]), true)
  assert.equal(replay([524, 524, 521, 530, 523], 92), false)
  assert.equal(replay([524, 524, 950, 270, 360]), false)
  assert.equal(replay([524, 524, 524]), false)
})

test('fine corrections on Windows use one tick and still coalesce a network burst', (t) => {
  const { pointer, pixels } = receiver(t)
  for (let i = 1; i <= 20; i++) pointer.move({ x: i / pc.width, y: 0.5, interval: 24 })
  assert.deepEqual(pixels, [])
  t.mock.timers.tick(4)
  assert.ok(pixels[0] > 0 && pixels[0] < 20)
  pointer.flush()
  pointer.move({ x: 20.75 / pc.width, y: 0.5, interval: 30 })
  t.mock.timers.tick(4)
  assert.equal(pixels.at(-1), 21)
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

test('a closed loop delivered in bursts keeps its arcs even when its endpoints coincide', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const ring = (angle) => ({
    x: 0.5 + (500 * Math.cos(angle)) / pc.width,
    y: 0.5 + (500 * Math.sin(angle)) / pc.height,
  })
  const positions = []
  const pointer = new DesktopPointer(ring(0), pc, (p) => positions.push(p))
  for (let i = 1; i <= 96; i++) {
    pointer.move({ ...ring((i * Math.PI) / 48), interval: 8 })
    if (i % 12 === 0) t.mock.timers.tick(96)
  }
  for (const p of positions) {
    const radius = Math.hypot((p.x - 0.5) * pc.width, (p.y - 0.5) * pc.height)
    assert.ok(Math.abs(radius - 500) < 1)
  }
  assert.deepEqual(positions.at(-1), ring(2 * Math.PI))
  const count = positions.length
  for (let i = 1; i <= 24; i++) pointer.move({ ...ring((i * Math.PI) / 12), interval: 4 })
  t.mock.timers.tick(80)
  assert.ok(positions.slice(count).some((p) => p.x < 0.33))
  assert.deepEqual(positions.at(-1), ring(2 * Math.PI))
})

test('a timed turn is preserved, but a click or release immediately ends interpolation', (t) => {
  const { pixels, pointer } = receiver(t)
  for (const x of [0.1, 0.2, 0.3, 0.2, 0.1]) pointer.move({ x, y: 0.5, interval: 8 })
  t.mock.timers.tick(40)
  assert.ok(Math.max(...pixels) > pc.width * 0.24)
  assert.equal(pixels.at(-1), 256)
  for (const x of [0.2, 0.4, 0.6]) pointer.move({ x, y: 0.5, interval: 8 })
  pointer.flush()
  assert.equal(pixels.at(-1), 1536)
  pointer.move({ x: 0.9, y: 0.5, interval: 8 })
  const before = pixels.length
  pointer.cancel()
  t.mock.timers.tick(100)
  assert.equal(pixels.length, before)
})

test('receiver timing distinguishes sender pauses from excess arrival delay', () => {
  const pointer = new DesktopPointer(
    start,
    pc,
    () => {},
    () => () => {},
  )
  for (const [when, interval] of [
    [0, 0],
    [10, 10],
    [110, 10],
    [110, 8],
    [200, 90],
    [1200, 1000],
  ]) {
    pointer.move({ ...start, interval }, when)
  }
  assert.deepEqual(pointer.timing, { samples: 4, pauses: 1, gaps: 1, peak: 90, periodic: false })
  pointer.cancel()
})
test('Mac subdivides timed travel without extending the duration or changing click order', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const points = []
  const p = new DesktopPointer(start, mac, ({ x }) => points.push(x), undefined, 2)
  p.move({ x: 0.5, y: 0.5, interval: 8 })
  t.mock.timers.tick(8)
  assert.deepEqual(points, [0.125, 0.25, 0.375, 0.5])
  for (let i = 1; i <= 12; i++) p.move({ x: 0.5 + i / 32, y: 0.5, interval: 8 })
  t.mock.timers.tick(2)
  assert.equal(points.at(-1), 0.5 + 1.75 / 128)
  p.flush()
  t.mock.timers.tick(100)
  assert.deepEqual(points.slice(5), [0.875])
})

test('a 112 ms burst on the Mac receiver catches up without double compression or drift', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const steps = [0]
  const p = new DesktopPointer(start, mac, ({ x }) => steps.push(x * mac.width), undefined, 2)
  for (let i = 1; i <= 14; i++) p.move({ x: (i * 8) / mac.width, y: 0.5, interval: 8 })
  t.mock.timers.tick(80)
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] - steps[i - 1] <= 3.5 + 1e-8)
  assert.equal(steps.at(-1), 112)
})

test('late receiver timers recover one missed sample without jumping across a burst', () => {
  for (const ms of [2, 4]) {
    let tick
    const pixels = []
    const pointer = new DesktopPointer(
      start,
      pc,
      (p) => pixels.push(p.x * pc.width),
      (run) => {
        tick = run
        return () => {
          tick = undefined
        }
      },
      ms,
    )
    pointer.move({ x: 8 / pc.width, y: 0.5, interval: 8 })
    tick(ms * 2)
    assert.equal(pixels.at(-1), ms * 2)
    if (ms === 2) tick(4)
    assert.equal(pixels.at(-1), 8)
    for (let i = 2; i <= 10; i++) pointer.move({ x: (i * 8) / pc.width, y: 0.5, interval: 8 })
    tick(120)
    assert.ok(pixels.at(-1) <= 8 + ms * 2 + 1e-8)
    pointer.flush()
    assert.equal(pixels.at(-1), 80)
    assert.equal(tick, undefined)
  }
})
