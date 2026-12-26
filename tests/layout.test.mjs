import test from 'node:test'
import assert from 'node:assert/strict'
import { diagram, across, onSeam, validLayout, alignments, placement } from '../src/layout.ts'
import { sides, opposite, command } from '../src/input.ts'
const big = { width: 1600, height: 1200, x: -1600, y: -300 }
const small = { width: 800, height: 600 }

test('display placement uses the release point and ignores click jitter', () => {
  const area = { x: 55, y: 360, width: 620, height: 148 }
  const start = { x: 470, y: 435 }
  assert.equal(placement(start, { x: 473, y: 433 }, area), undefined)
  assert.equal(placement(start, { x: 160, y: 435 }, area), 'left')
  assert.equal(placement(start, { x: 370, y: 380 }, area), 'top')
  assert.equal(placement(start, { x: 370, y: 510 }, area), 'bottom')
  assert.equal(placement(start, { x: 630, y: 435 }, area), 'right')
})

test('overlap limits apply equally to entry and return in logical pixels', () => {
  assert.equal(onSeam({ x: -1, y: -200 }, big, small, 'right', 'center'), undefined)
  assert.equal(onSeam({ x: -1, y: 0 }, big, small, 'right', 'center'), 0)
  assert.equal(onSeam({ x: -1, y: 300 }, big, small, 'right', 'center'), 0.5)
  assert.equal(onSeam({ x: -1, y: 0 }, big, small, 'right', 'full'), 0.25)
  assert.equal(onSeam({ x: -1200, y: -300 }, big, small, 'top', 'end'), undefined)
  for (const side of sides)
    for (const alignment of alignments)
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const u = across(t, small, big, side, alignment)
        assert.equal(across(u, big, small, opposite[side], alignment), t)
      }
})
test('diagram reflects placement and rejects malformed peer descriptions', () => {
  const [a, b] = diagram(big, small, 'left', 'center')
  assert.equal(a.x, b.width)
  assert.equal(b.y, 300)
  assert.equal(diagram(big, small, 'top', 'end')[1].x, 800)
  const layout = { ...small, scale: 1.5, side: 'right', alignment: 'full' }
  assert.ok(validLayout(layout))
  for (const bad of [
    { scale: 0 },
    { scale: Infinity },
    { height: -1 },
    { width: '1920' },
    { side: 'rightdown' },
    { alignment: 'bad' },
  ])
    assert.ok(!validLayout({ ...layout, ...bad }))
})

import { EdgeDwell } from '../src/layout.ts'
test('desktop entry requires a fresh uninterrupted dwell, even after a drag at the edge', () => {
  const d = new EdgeDwell()
  let now = 0
  const hover = (n) => Array.from({ length: n }, () => d.sample(true, false, (now += 16)))
  assert.ok(!hover(4).some(Boolean))
  assert.equal(d.sample(true, true), false)
  assert.ok(!hover(30).some(Boolean))
  assert.equal(d.sample(false, false), false)
  assert.deepEqual(hover(5), [false, false, false, false, true])
  assert.ok(!hover(4).some(Boolean))
  d.reset()
  assert.ok(!hover(4).some(Boolean))
})

test('a stalled probe and a burst of buffered replies cannot trigger a crossing', () => {
  const d = new EdgeDwell()
  for (const now of [0, 16, 32, 48, 300, 300, 300, 300, 300, 300, 300, 301, 316, 332, 348])
    assert.equal(d.sample(true, false, now), false)
  assert.equal(d.sample(true, false, 364), true)
})

test('a remote pointer left at the join cannot take control again on timeout', () => {
  const d = new EdgeDwell()
  d.reset(true)
  for (let tick = 0; tick < 600; tick++) assert.equal(d.sample(true, false), false)
  assert.equal(d.sample(false, false), false)
  for (let tick = 1; tick <= 5; tick++) assert.equal(d.sample(true, false, tick * 16), tick === 5)
})

import { desktopStep } from '../src/layout.ts'
test('a half-screen swipe travels half the remote desktop without a button event', () => {
  for (const [width, height] of [
    [1512, 982],
    [2560, 1440],
    [3840, 2160],
  ]) {
    for (const side of sides) {
      const x = side === 'left' ? 1 : 0,
        y = side === 'top' ? 1 : 0
      let point = { x, y }
      const dx = ((x ? -1 : 1) * width) / 200,
        dy = ((y ? -1 : 1) * height) / 200
      for (let i = 0; i < 100; i++) {
        const step = desktopStep(point, dx, dy, { width, height }, side)
        assert.equal(step.returning, false)
        assert.equal(step.move.button, 0)
        for (const mac of [true, false]) assert.match(command(step.move, mac, !mac), /^move /)
        point = step.move
      }
      assert.ok(Math.abs(point.x - 0.5) < 1e-10 && Math.abs(point.y - 0.5) < 1e-10)
      assert.ok(desktopStep(point, -dx * 102, -dy * 102, { width, height }, side).returning)
    }
  }
})

import { peerArrangement } from '../src/layout.ts'
test('paired layouts converge on either edit, concurrent edits, stale messages and reconnect', () => {
  const a = { ...small, scale: 1, side: 'right', alignment: 'full', revision: 0 }
  const b = { ...big, scale: 2, side: 'left', alignment: 'full', revision: 0 }
  for (const [local, peer] of [
    [a, b],
    [b, a],
  ])
    for (const side of sides)
      for (const alignment of alignments) {
        const stale = { ...local }
        Object.assign(local, { side, alignment, revision: local.revision + 1 })
        Object.assign(peer, peerArrangement(peer, local, 'A', 'B'))
        assert.equal(peer.side, opposite[side])
        assert.equal(peer.alignment, alignment)
        assert.equal(peerArrangement(local, peer, 'B', 'A'), undefined)
        assert.equal(peerArrangement(peer, stale, 'A', 'B'), undefined)
      }
  a.side = 'top'
  b.side = 'left'
  a.revision++
  b.revision++
  const fromA = peerArrangement(b, a, 'B', 'A')
  const fromB = peerArrangement(a, b, 'A', 'B')
  assert.equal(fromA, undefined)
  Object.assign(a, fromB)
  assert.equal(a.side, 'right')
  assert.equal(peerArrangement(b, a, 'B', 'A'), undefined)
  for (const revision of [undefined, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER])
    assert.equal(peerArrangement(a, { ...b, revision }, 'A', 'B'), undefined)
})
