import test from 'node:test'
import assert from 'node:assert/strict'
import { LoadGuard, hardwareLimit, recoveryDelay, validLimit, videoRate } from '../src/capacity.ts'
test('only a group recovering from reduced resolution staggers its keyframes', () => {
  for (const n of [3, 4, 5]) {
    const reduced = videoRate(n, true)
    const full = videoRate(n, false)
    const steps = Array.from({ length: n }, (_, slot) => recoveryDelay(slot, reduced, full))
    assert.equal(steps[0], 0)
    assert.equal(new Set(steps).size, n)
    assert.ok(Math.max(...steps) <= 4000)
    assert.equal(recoveryDelay(4, full, reduced), 0)
    assert.equal(recoveryDelay(4, reduced, 60), 0)
  }
  assert.equal(recoveryDelay(3, 24, 30), 0)
})
test('video budgets follow live windows and recover as load drops', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => videoRate(n, false)),
    [60, 60, 40, 30, 24],
  )
  assert.deepEqual(
    [5, 4, 3, 2, 1].map((n) => videoRate(n, true)),
    [15, 15, 20, 30, 60],
  )
})
test('the limiting hardware resource decides the initial window budget', () => {
  for (const [threads, gib, expected] of [
    [4, 32, 2],
    [16, 8, 2],
    [6, 12, 3],
    [8, 16, 4],
    [12, 23.8, 5],
    [24, 16, 4],
    [64, 128, 5],
  ]) {
    assert.equal(hardwareLimit(threads, gib * 2 ** 30), expected)
  }
  for (const invalid of [1, 2.5, 6, Infinity, '4', null, {}, undefined])
    assert.ok(!validLimit(invalid))
})
test('a CPU spike does not reduce capacity and recovery needs sustained headroom', () => {
  const load = new LoadGuard()
  let idle = 0,
    total = 0
  const add = (n) => load.sample({ idle: (idle += n), total: (total += 100) })
  for (const i of [40, 4, 5, 30, 3, 4]) assert.equal(add(i), false)
  assert.equal(load.busy, false)
  assert.equal(add(5), true)
  assert.equal(load.busy, true)
  for (const i of [10, 45, 15, 24, 35]) assert.equal(add(i), false)
  assert.equal(add(30), true)
  assert.equal(load.busy, false)
})
test('thermal and severe clock limits reduce video budgets until sustained recovery', () => {
  for (const [thermal, speed] of [
    ['serious', 100],
    ['critical', 100],
    ['unknown', 50],
  ]) {
    const load = new LoadGuard()
    const sample = (n, hot = false) =>
      load.sample({ idle: n * 60, total: n * 100 }, hot ? thermal : 'nominal', hot ? speed : 100)
    assert.ok(sample(1, true))
    assert.equal(sample(2, true), false)
    assert.ok(load.busy)
    for (let n = 3; n <= 4; n++) assert.equal(sample(n), false)
    assert.ok(sample(5))
    assert.equal(load.busy, false)
  }
})
test('repeated freezes in moving video lower load even when CPU is idle', () => {
  const load = new LoadGuard()
  let n = 0
  const tick = () => load.sample({ idle: ++n * 80, total: n * 100 })
  const start = { frames: 30, freezes: 4, frozenMs: 1000 }
  const stalled = { frames: 51, freezes: 6, frozenMs: 1600 }
  load.observe({}, stalled)
  load.observe(start, { ...stalled, frames: 32 })
  load.observe(start, { ...stalled, freezes: 5 })
  assert.equal(tick(), false)
  assert.equal(load.busy, false)
  load.observe(start, stalled)
  assert.ok(tick())
  assert.ok(load.busy)
  for (let i = 0; i < 11; i++) assert.equal(tick(), false)
  assert.ok(tick())
  assert.equal(load.busy, false)
})
