import test from 'node:test'
import assert from 'node:assert/strict'
import { FileEdge, WindowDrag, fillsWorkArea, viewerBounds } from '../src/drag.ts'
import { embeddedPng } from '../ui/image.ts'

test('only read bounded, embedded PNGs and tolerate cancelled drops', async () => {
  let reads = 0
  const read = () => {
    reads++
  }
  const png = { type: 'image/png', size: 1, arrayBuffer: read }
  for (const override of [
    { size: 3900001 },
    { size: 0 },
    { type: 'text/uri-list' },
    { type: 'image/svg+xml' },
  ])
    assert.equal(await embeddedPng({ ...png, ...override }), undefined)
  assert.equal(reads, 0)
  assert.equal(
    await embeddedPng({
      ...png,
      arrayBuffer: async () => {
        throw Error('Cancelled')
      },
    }),
    undefined,
  )
  const bytes = Uint8Array.of(137, 80, 78, 71)
  assert.deepEqual(await embeddedPng(new File([bytes], 'test.png', { type: 'image/png' })), bytes)
})

const bounds = { x: -1000, y: 0, width: 1000, height: 800 }
const remote = { width: 600, height: 400, side: 'left', scale: 1, alignment: 'center' }
function probe(x, y, down = true) {
  return {
    point: { x, y },
    origin: { x: (x - 100) * 1.5, y: (y - 10) * 1.5 },
    down,
    id: 31,
    title: true,
    scale: 1.5,
    width: 750,
    height: 450,
  }
}
for (const [side, x, y] of [
  ['left', -1000, 400],
  ['right', -1, 400],
  ['top', -500, 0],
  ['bottom', -500, 799],
]) {
  test('share once on release at ' + side + ' with scaled native coordinates', () => {
    const tracker = new WindowDrag()
    const start = probe(-500, 400)
    const sample = (p) => tracker.sample(p, bounds, side)
    assert.equal(sample(start), undefined)
    assert.equal(sample(probe(x, y)), undefined)
    assert.deepEqual(sample(probe(x, y, false)), { id: 31, origin: start.origin, along: 0.5 })
    assert.equal(sample(probe(x, y, false)), undefined)
  })
}

test('file drags, clicks, resizes, snap, switching windows and cancelled drags stay local', () => {
  const begin = probe(-500, 400),
    edge = probe(-1, 400),
    end = probe(-1, 400, false)
  for (const gesture of [
    [{ ...begin, title: false }, edge, end],
    [begin, { ...edge, origin: begin.origin }, { ...end, origin: begin.origin }],
    [begin, { ...edge, id: 32 }, edge, end],
    [begin, { ...edge, width: 801 }, end],
    [begin, edge, { ...end, height: 700 }],
    [begin, end],
    [begin, edge, probe(-30, 400, false)],
    [probe(-20, 400), edge, end],
    [begin, probe(-50, 400), null, end],
  ]) {
    const tracker = new WindowDrag()
    for (const p of gesture) {
      if (!p) tracker.cancel()
      else assert.equal(tracker.sample(p, bounds, 'right'), undefined)
    }
  }
})
test('a fast held drag tolerates one delayed window frame and clears it between drops', () => {
  const start = probe(-500, 400),
    mid = probe(-245, 400),
    edge = probe(-1, 400)
  const ahead = { ...mid, origin: start.origin }
  const late = { ...edge, origin: mid.origin }
  const end = probe(-1, 400, false)
  for (const windows of [false, true]) {
    const tracker = new WindowDrag()
    const sample = (p) => tracker.sample(p, bounds, 'right', remote, 'full', windows)
    for (let n = 0; n < 20; n++) {
      for (const p of [start, ahead, late]) assert.equal(sample(p), undefined)
      assert.equal(tracker.ready, true)
      assert.deepEqual(sample(end), { id: 31, origin: start.origin, along: 0.5 })
      assert.equal(tracker.windowId, undefined)
      for (const gesture of [
        [start, late, end],
        [start, ahead, { ...late, title: false }, end],
        [start, ahead, { ...late, down: false }],
        [start, ahead, late, probe(-100, 400, false)],
        [start, ahead, { ...late, id: 42 }, end],
      ])
        for (const p of gesture) assert.equal(sample(p), undefined)
    }
  }
})
test('Windows Snap on release preserves a confirmed title drag and its original size', () => {
  const start = probe(-500, 400)
  const end = { ...probe(-1000, 400, false), width: 740, height: 1200, origin: start.origin }
  const offer = (middle, last = end) => {
    const tracker = new WindowDrag()
    return [start, ...middle, last]
      .map((p) => tracker.sample(p, bounds, 'left', remote, 'full', true))
      .at(-1)
  }
  const edge = probe(-1000, 400)
  assert.deepEqual(offer([edge]), {
    id: 31,
    along: 0.5,
    origin: start.origin,
    snapped: { width: 750, height: 450 },
  })
  assert.equal(offer([]), undefined)
  assert.equal(offer([probe(-950, 400)]), undefined)
  assert.equal(offer([edge, probe(-950, 400)]), undefined)
  assert.equal(offer([edge], { ...end, id: 32 }), undefined)
  assert.equal(offer([{ ...edge, width: 850 }]), undefined)
})
test('a title bar can drop before OS tiling, only within the selected 24-point strip', () => {
  const sample = (held, end) => {
    const tracker = new WindowDrag()
    return [probe(-500, 400), held, end].map((p) => tracker.sample(p, bounds, 'right')).at(-1)
  }
  assert.ok(sample(probe(0, 400), probe(0, 400, false)))
  assert.ok(sample(probe(-1, 400), probe(-8, 400, false)))
  assert.ok(sample(probe(-8, 400), probe(-8, 400, false)))
  assert.ok(sample(probe(-24, 400), probe(-24, 400, false)))
  assert.equal(sample(probe(-1, 400), probe(-25, 400, false)), undefined)
  assert.equal(sample(probe(-1, 400), probe(10, 400, false)), undefined)
  assert.equal(sample(probe(-1, 400), probe(0, 805, false)), undefined)
})
test('only release along the configured overlap can offer a window', () => {
  const tracker = new WindowDrag()
  function offer(y) {
    const sample = (p) => tracker.sample(p, bounds, 'right', remote, 'center')
    sample(probe(-800, y))
    sample(probe(-40, y))
    return sample(probe(-1, y, false))
  }
  assert.equal(offer(100), undefined)
  assert.equal(offer(300).along, 0.25)
})

test('viewer placement stays in the receiving work area on every side', () => {
  const area = { x: -1680, y: 30, width: 1680, height: 1020 }
  assert.deepEqual(viewerBounds(area, 'left', 0.25), { x: -1680, y: 261, width: 1024, height: 630 })
  assert.deepEqual(viewerBounds(area, 'right', 1), { x: -1024, y: 420, width: 1024, height: 630 })
  assert.deepEqual(viewerBounds(area, 'top', 0), { x: -1680, y: 30, width: 1024, height: 630 })
  assert.deepEqual(viewerBounds(area, 'bottom', 1), { x: -1024, y: 420, width: 1024, height: 630 })
  assert.deepEqual(viewerBounds({ ...bounds, height: 600 }, 'bottom', 0.1), {
    ...bounds,
    height: 600,
  })
})

test('only the active viewer can return by dragging partway across the join', () => {
  function gesture(id, side, start, middle, end, y = 400) {
    const tracker = new WindowDrag()
    function step(x, down) {
      const p = probe(x, y, down)
      p.grab = { x: 250, y: 10 }
      p.origin.x = (x - 250) * p.scale + 600 // different physical display origin
      return tracker.sample(p, bounds, side, remote, 'center', true, id)
    }
    step(start, true)
    step(middle, true)
    const hint = tracker.ready
    const drop = step(end, false)
    assert.equal(tracker.ready, false)
    return [hint, !!drop]
  }
  assert.deepEqual(gesture(31, 'left', -400, -890, -890), [true, true])
  assert.deepEqual(gesture(31, 'right', -600, -120, -120), [true, true])
  assert.deepEqual(gesture(31, 'right', -600, -120, -200), [true, false])
  assert.deepEqual(gesture(31, 'right', -175, -120, -120), [false, false])
  assert.deepEqual(gesture(32, 'right', -600, -120, -120), [false, false])
  assert.deepEqual(gesture(31, 'right', -600, -120, -120, 20), [false, false])
})

test('edge file target requires a drag, stays within the selected display and cancels on retreat or release', () => {
  for (const [side, x, y] of [
    ['left', -1000, 5],
    ['right', -1, 799],
    ['top', -999, 0],
    ['bottom', -2, 799],
  ]) {
    const t = new FileEdge()
    const start = { x: -500, y: 400 }
    const edge = { x, y }
    const sample = (point, down = true) => t.sample(point, down, bounds, side, remote)
    assert.equal(sample(edge), undefined)
    assert.equal(sample(edge, false), undefined)
    assert.equal(sample(start), undefined)
    const zone = sample(edge)
    assert.ok(zone)
    assert.ok(
      zone.x >= bounds.x && zone.x + zone.width <= 0 && zone.y >= 0 && zone.y + zone.height <= 800,
    )
    assert.equal(sample({ x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 }), zone)
    assert.equal(sample(start), undefined)
    assert.ok(sample(edge))
    assert.equal(sample(edge, false), undefined)
    assert.equal(sample(edge), undefined)
  }
})
test('file target requires peer layout and honors partial seams', () => {
  const t = new FileEdge()
  t.sample({ x: -500, y: 40 }, true, bounds, 'right', remote, 'center')
  assert.equal(t.sample({ x: -1, y: 40 }, true, bounds, 'right', remote, 'center'), undefined)
  assert.ok(t.sample({ x: -1, y: 410 }, true, bounds, 'right', remote, 'center'))
  assert.equal(t.sample({ x: -1, y: 40 }, true, bounds, 'right', remote, 'center'), undefined)
  assert.equal(t.sample({ x: -1, y: 410 }, true, bounds, 'right'), undefined)
  assert.equal(t.sample({ x: -1, y: 410 }, true, bounds, 'right', remote, 'center'), undefined)
})

test('Windows reanchors after drag-to-restore and still requires a real title drag', () => {
  function run(steps) {
    const tracker = new WindowDrag()
    return steps.map((p) => tracker.sample(p, bounds, 'left', remote, 'full', true)).at(-1)
  }
  const max = { ...probe(-400, 300), width: 1500, height: 1200, zoomed: true }
  const restored = { ...probe(-440, 310), zoomed: false, moveSize: true }
  const at = probe(-988, 310)
  const end = probe(-988, 310, false)
  assert.deepEqual(run([max, restored, at, end]), {
    id: 31,
    origin: restored.origin,
    along: 310 / 800,
  })
  assert.equal(run([max, restored, end]), undefined)
  assert.equal(run([max, { ...restored, id: 32 }, at, end]), undefined)
  assert.equal(run([max, { ...restored, title: false }, at, end]), undefined)
  assert.equal(run([max, restored, { ...at, width: 760 }, end]), undefined)
})

test('ordinary and restored title drags alternate without stale releases on either OS', () => {
  assert.ok(fillsWorkArea({ x: -992, y: 8, width: 984, height: 784 }, bounds))
  assert.ok(!fillsWorkArea({ ...bounds, width: 890 }, bounds))
  for (const windows of [false, true]) {
    const tracker = new WindowDrag()
    const sample = (p) => tracker.sample(p, bounds, 'left', remote, 'full', windows)
    const full = { ...probe(-400, 300), width: 1500, height: 1200, zoomed: true }
    const start = { ...probe(-440, 310), zoomed: false, moveSize: windows }
    const end = probe(-995, 310, false)
    for (let n = 0; n < 20; n++) {
      if (n % 2) assert.equal(sample(full), undefined)
      assert.equal(sample(start), undefined)
      assert.equal(sample(probe(-995, 310)), undefined)
      assert.deepEqual(sample(end), { id: 31, origin: start.origin, along: 310 / 800 })
      assert.equal(sample(end), undefined)
    }
    sample(full)
    sample(start)
    assert.equal(sample(end), undefined)
    sample(full)
    sample({ ...start, title: false })
    sample(probe(-995, 310))
    assert.equal(sample(end), undefined)
  }
})

test('Windows can restore through intermediate sizes before the title starts tracking', () => {
  const max = { ...probe(-400, 300), width: 1500, height: 1200, zoomed: true }
  const partial = { ...probe(-441, 310), width: 950, moveSize: true }
  const restored = { ...probe(-490, 310), moveSize: true }
  const edge = probe(-988, 310)
  const end = probe(-988, 310, false)
  function run(steps) {
    const tracker = new WindowDrag()
    const result = steps.map((p) => tracker.sample(p, bounds, 'left', remote, 'full', true)).at(-1)
    return [result, tracker.lastResult]
  }
  for (const zoomed of [true, false]) {
    const [drop, note] = run([max, { ...partial, zoomed }, restored, edge, end])
    assert.deepEqual(drop, { id: 31, origin: restored.origin, along: 310 / 800 })
    assert.match(note, /detected/)
  }
  for (const changed of [{ title: false }, { id: 32 }, { scale: 1 }, { moveSize: false }]) {
    assert.equal(run([max, partial, { ...restored, ...changed }, edge, end])[0], undefined)
  }
  assert.equal(run([max, partial, restored, end])[0], undefined)
  assert.equal(run([max, partial, restored, edge, { ...end, id: 32 }])[0], undefined)
  assert.equal(
    run([max, partial, restored, edge, { ...edge, moveSize: true, width: 999 }, end])[0],
    undefined,
  )
  assert.match(run([partial, restored, edge, end])[1], /size changed/)
  assert.match(run([restored, edge, probe(-940, 310, false)])[1], /closer/)
})

test('Windows outline drag must finish with the same moved, unresized window', () => {
  const start = probe(-400, 330)
  const held = { ...probe(-990, 330), origin: start.origin, moveSize: true }
  const release = probe(-990, 330, false)
  function run(middle, end) {
    const tracker = new WindowDrag()
    return [start, middle, end]
      .map((p) => tracker.sample(p, bounds, 'left', remote, 'full', true))
      .at(-1)
  }
  assert.ok(run(held, release))
  assert.equal(run({ ...held, moveSize: false }, release), undefined)
  assert.equal(run(held, { ...release, width: 999 }), undefined)
  assert.equal(run(held, { ...release, origin: start.origin }), undefined)
  assert.equal(run(held, { ...release, id: 5 }), undefined)
})

test('a second viewer uses free space or leaves the first title bar reachable', () => {
  for (const width of [1280, 1920, 2560]) {
    for (const side of ['left', 'right']) {
      const area = { x: -width, y: 40, width, height: 900 }
      const first = viewerBounds(area, side, 0.5)
      const other = viewerBounds(area, side, 0.5, first)
      assert.ok(other.x >= area.x && other.x + other.width <= 0)
      assert.ok(other.y >= area.y && other.y + other.height <= area.y + area.height)
      assert.ok(other.width >= 460)
      if (width >= 1920)
        assert.ok(other.x + other.width <= first.x || first.x + first.width <= other.x)
      else assert.notEqual(other.x, first.x)
    }
  }
})

test('five viewers have distinct origins and stay within the usable display', () => {
  for (const width of [1024, 1440, 1920, 3840]) {
    const area = { x: -width, y: 30, width, height: 740 },
      windows = []
    for (let n = 0; n < 5; n++) {
      const next = viewerBounds(area, 'left', 0.5, windows[0], windows)
      assert.ok(
        next.x >= area.x && next.x + next.width <= 0 && next.y >= 30 && next.y + next.height <= 770,
      )
      assert.ok(windows.every((w) => Math.abs(w.x - next.x) >= 40 || Math.abs(w.y - next.y) >= 40))
      windows.push(next)
    }
  }
})
