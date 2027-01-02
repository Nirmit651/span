import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { Playback } from '../src/playback.ts'

const screen = { id: 5, bounds: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 }
const extra = { ...screen, id: 9, bounds: { ...screen.bounds, x: 1512, y: 982 } }
function fixture(t, limit = 2, prepare = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = [],
    warnings = []
  const trial = new Playback(
    (line) => writes.push(line),
    (msg) => warnings.push(msg),
    () => {},
  )
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: t.mock.fn(),
  })
  if (prepare) trial.prepare([screen], limit, () => child)
  else trial.start([screen], () => child, limit)
  return { trial, child, writes, warnings }
}
test('temporary screen is isolated from arrangement and returned before shutdown', async (t) => {
  const { trial, child, writes, warnings } = fixture(t)
  assert.ok(trial.expected([screen, extra]))
  child.stdout.write('ready 9\n')
  trial.reply('playing')
  assert.equal(trial.phase, 'playing')
  assert.deepEqual(
    [screen, extra].filter((d) => trial.physical(d)),
    [screen],
  )
  assert.equal(trial.expected([screen]), false)
  assert.equal(trial.expected([screen, { ...extra, id: 10 }]), false)
  assert.equal(trial.expected([{ ...screen, scaleFactor: 1 }, extra]), false)
  let closed = false
  const waiting = trial.whenClosed().then(() => {
    closed = true
  })
  trial.stop()
  trial.stop()
  assert.deepEqual(writes, ['playback 9 0', 'endplayback'])
  assert.equal(child.stdin.writableEnded, false)
  trial.reply('playbackend')
  assert.equal(child.stdin.writableEnded, true)
  await Promise.resolve()
  assert.equal(closed, false)
  child.emit('close')
  await waiting
  assert.equal(closed, true)
  assert.equal(trial.whenClosed(), undefined)
  t.mock.timers.tick(10000)
  assert.equal(trial.phase, undefined)
  assert.equal(child.kill.mock.callCount(), 0)
  assert.deepEqual(warnings, [])
})
test('cancel during startup ignores late readiness and terminates a stuck child', (t) => {
  const { trial, child, writes } = fixture(t)
  trial.stop()
  child.stdout.write('ready 9\n')
  t.mock.timers.tick(16000)
  assert.equal(child.kill.mock.callCount(), 1)
  assert.deepEqual(writes, [])
})
test('display process crash restores the source without terminating the peer', (t) => {
  const { trial, child, writes, warnings } = fixture(t)
  child.stdout.write('ready 9\n')
  trial.reply('playing')
  child.emit('close', 1)
  assert.deepEqual(writes, ['playback 9 0', 'endplayback'])
  assert.equal(warnings.length, 1)
  assert.equal(trial.phase, undefined)
})
for (const line of ['ready 5', 'ready 0', 'ready 4294967296', 'ready 9 extra', 'ready -1']) {
  test('rejects invalid or existing playback display ' + line, (t) => {
    const { child, writes, warnings } = fixture(t)
    child.stdout.write(line + '\n')
    assert.equal(child.stdin.writableEnded, true)
    assert.equal(warnings.length, 1)
    assert.deepEqual(writes, [])
  })
}
test('helper startup failure and timeout stay local and reveal normal sharing', (t) => {
  const { trial, child, writes, warnings } = fixture(t)
  child.emit('error', new Error('missing helper'))
  child.emit('close', -1)
  assert.equal(trial.phase, undefined)
  assert.equal(warnings.length, 1)
  assert.deepEqual(writes, [])
})
test('a missing placement acknowledgement has bounded cleanup', (t) => {
  const { trial, child, writes, warnings } = fixture(t)
  child.stdout.write('ready 9\n')
  t.mock.timers.tick(8000)
  assert.equal(trial.phase, 'returning')
  trial.reply('playing')
  assert.equal(trial.phase, 'returning')
  assert.equal(warnings.length, 1)
  t.mock.timers.tick(3000)
  assert.ok(child.stdin.writableEnded)
  assert.deepEqual(writes, ['playback 9 0', 'endplayback'])
})

function attach(t, trial) {
  const writes = [],
    warnings = []
  const second = new Playback(
    (line) => writes.push(line),
    (message) => warnings.push(message),
    () => {},
    trial,
  )
  const launch = t.mock.fn(() => assert.fail('Duplicate display'))
  return { second, writes, warnings, launch }
}

test('two simultaneous drops share one display and either slot can be reused', (t) => {
  const { trial, child, writes } = fixture(t)
  const pair = attach(t, trial)
  const { second, launch } = pair
  second.start([screen], launch)
  child.stdout.write('ready 9\n')
  assert.deepEqual(writes, ['playback 9 0'])
  assert.deepEqual(pair.writes, ['playback 9 1'])
  for (const member of [trial, second]) member.reply('playing')
  for (const member of [trial, second]) {
    member.stop()
    member.reply('playbackend')
    assert.equal(member.phase, undefined)
    assert.equal(child.stdin.writableEnded, false)
    member.start([screen, extra], launch)
    member.reply('playing')
    assert.ok(member.expected([screen, extra]))
    assert.ok(!member.physical(extra))
  }
  trial.stop()
  second.stop()
  second.reply('playbackend')
  assert.equal(child.stdin.writableEnded, false)
  trial.reply('playbackend')
  assert.equal(child.stdin.writableEnded, true)
  child.emit('close')
  t.mock.timers.tick(10000)
  assert.deepEqual(pair.warnings, [])
  assert.equal(child.kill.mock.callCount(), 0)
})

test('a second placement failure preserves the first video and display', (t) => {
  const { trial, child } = fixture(t)
  child.stdout.write('ready 9\n')
  trial.reply('playing')
  const { second, warnings, launch } = attach(t, trial)
  second.start([screen, extra], launch)
  second.reply('playbackfailed')
  second.reply('playbackend')
  assert.equal(warnings.length, 1)
  assert.equal(second.phase, undefined)
  assert.equal(trial.phase, 'playing')
  assert.equal(child.stdin.writableEnded, false)
})
test('one virtual Windows output serves multiple slots and rejects replacement displays', (t) => {
  const { trial, child, writes } = fixture(t)
  const { second, writes: more, launch } = attach(t, trial)
  child.stdout.write('ready virtual\n')
  const extended = [screen, { ...extra, id: -25 }]
  assert.ok(trial.expected(extended))
  trial.reply('playing')
  second.start(extended, launch)
  second.reply('playing')
  assert.equal(trial.expected([screen, extra]), false)
  assert.equal(trial.expected([screen]), false)
  assert.deepEqual(writes, ['playbackvirtual 0'])
  assert.deepEqual(more, ['playbackvirtual 1'])
  trial.stop()
  trial.reply('playbackend')
  assert.ok(!child.stdin.writableEnded)
  second.stop()
  second.reply('playbackend')
  assert.ok(child.stdin.writableEnded)
  child.emit('close', 0)
})
test('Window dragging keeps one virtual display through independent drops and returns', async (t) => {
  const { trial, child, writes, warnings } = fixture(t, 5, true)
  const extended = [screen, extra]
  const launch = () => assert.fail('Unexpected display switch')
  assert.equal(trial.standby, 'preparing')
  assert.equal(trial.phase, undefined)
  child.stdout.write('ready virtual\n')
  assert.equal(trial.standby, 'ready')
  assert.ok(trial.expected(extended))
  assert.deepEqual(writes, [])
  const slots = Array.from(
    { length: 5 },
    (_, i) =>
      new Playback(
        (line) => writes.push(line),
        assert.fail,
        () => {},
        trial,
        i,
      ),
  )
  for (let round = 0; round < 2; round++) {
    for (const [i, slot] of slots.entries()) {
      slot.start(extended, launch, 5)
      assert.equal(writes.at(-1), 'playbackvirtual ' + i)
      slot.reply('playing')
    }
    for (const slot of slots) {
      slot.stop()
      slot.reply('playbackend')
      assert.equal(slot.phase, undefined)
    }
    t.mock.timers.tick(20000)
    assert.equal(child.stdin.writableEnded, false)
    assert.equal(trial.physical(extra), false)
    assert.equal(trial.expected([screen]), false)
    assert.equal(trial.expected([screen, { ...extra, id: 11 }]), false)
  }
  const closed = trial.whenClosed()
  trial.releaseStandby()
  trial.releaseStandby()
  assert.equal(child.stdin.read().toString(), 'release\n')
  child.emit('close', 0)
  await closed
  assert.equal(trial.whenClosed(), undefined)
  assert.deepEqual(warnings, [])
})
test('turning off dragging waits for the last original, including a drop during startup', (t) => {
  const { trial, child, writes } = fixture(t, 2, true)
  trial.start([screen], assert.fail)
  assert.deepEqual(writes, [])
  child.stdout.write('ready virtual\n')
  trial.reply('playing')
  trial.releaseStandby()
  trial.stop()
  assert.equal(child.stdin.writableEnded, false)
  trial.reply('playbackend')
  assert.equal(child.stdin.writableEnded, true)
  child.emit('close', 0)
  assert.deepEqual(writes, ['playbackvirtual 0', 'endplayback'])
})
test('a rejected window keeps a prepared display ready for the next drop without flashing', (t) => {
  const { trial, child } = fixture(t)
  trial.unavailable = () => assert.fail('Corner parking needs a disconnected virtual monitor')
  child.stdout.write('ready virtual\n')
  trial.reply('playing')
  trial.prepare([screen, extra], 2, assert.fail)
  trial.stop()
  trial.reply('playbackend')
  assert.equal(trial.standby, 'ready')
  trial.start([screen, extra], assert.fail)
  trial.reply('playbackfailed')
  trial.reply('playbackend')
  assert.equal(trial.standby, 'ready')
  assert.equal(trial.phase, undefined)
  assert.equal(child.stdin.writableEnded, false)
  trial.start([screen, extra], assert.fail)
  trial.reply('playing')
  assert.equal(trial.phase, 'playing')
  trial.stop()
  trial.reply('playbackend')
  trial.releaseStandby()
  assert.ok(child.stdin.writableEnded)
  child.emit('close', 0)
  assert.equal(trial.standby, undefined)
})
for (const reason of ['cancel', 'timeout', 'crash', 'invalid']) {
  test('idle Windows display preparation cleans up on ' + reason, (t) => {
    const { trial, child, writes, warnings } = fixture(t, 2, true)
    if (reason === 'cancel') trial.releaseStandby()
    if (reason === 'timeout') t.mock.timers.tick(8000)
    if (reason === 'invalid') child.stdout.write('ready 123\n')
    if (reason !== 'crash') assert.ok(child.stdin.writableEnded)
    child.emit('close', reason === 'crash' ? 1 : 0)
    child.stdout.write('ready virtual\n')
    t.mock.timers.tick(20000)
    assert.equal(child.kill.mock.callCount(), 0)
    assert.equal(trial.standby, undefined)
    assert.equal(trial.whenClosed(), undefined)
    assert.deepEqual(writes, [])
    assert.equal(warnings.length, Number(reason !== 'cancel'))
  })
}
test('only pending windows fall back if a virtual output cannot be attached', (t) => {
  const { trial, child } = fixture(t)
  const { second, launch } = attach(t, trial)
  trial.unavailable = t.mock.fn()
  second.unavailable = assert.fail
  second.start([screen], launch)
  second.stop()
  child.emit('close', 1)
  assert.equal(trial.unavailable.mock.callCount(), 1)
  assert.equal(trial.phase, undefined)
})
for (const result of ['rejected', 'timeout', 'cancelled', 'no return', 'display still active']) {
  test('virtual corner fallback waits for safe display removal on ' + result, (t) => {
    const { trial, child } = fixture(t)
    trial.unavailable = t.mock.fn()
    if (result === 'timeout') t.mock.timers.tick(7500)
    else {
      child.stdout.write('ready virtual\n')
      trial.reply('playbackfailed')
      if (result === 'no return') t.mock.timers.tick(2500)
      else trial.reply('playbackend')
      if (result === 'cancelled') trial.stop()
    }
    assert.equal(trial.unavailable.mock.callCount(), 0)
    assert.ok(child.stdin.writableEnded)
    child.emit('close', result === 'display still active' ? 2 : 0)
    assert.equal(
      trial.unavailable.mock.callCount(),
      Number(['timeout', 'rejected'].includes(result)),
    )
    assert.equal(trial.phase, undefined)
  })
}
test('display failure returns both originals and clears every timer', (t) => {
  const { trial, child, writes } = fixture(t)
  child.stdout.write('ready 9\n')
  trial.reply('playing')
  const pair = attach(t, trial)
  pair.second.start([screen, extra], pair.launch)
  pair.second.reply('playing')
  child.emit('close', 1)
  t.mock.timers.tick(10000)
  assert.deepEqual(writes, ['playback 9 0', 'endplayback'])
  assert.deepEqual(pair.writes, ['playback 9 1', 'endplayback'])
  assert.equal(trial.phase, undefined)
  assert.equal(pair.second.phase, undefined)
  assert.equal(child.kill.mock.callCount(), 0)
})

test('only active playback windows share one helper and keep independent placements', (t) => {
  const { trial, child, writes } = fixture(t, 5)
  const members = [trial]
  for (let slot = 1; slot < 5; slot++) {
    const next = new Playback(
      (line) => writes.push(line),
      assert.fail,
      () => {},
      trial,
      slot,
    )
    next.start([screen], () => assert.fail('duplicate display'), 5)
    members.push(next)
  }
  child.stdout.write('ready 9\n')
  assert.deepEqual(
    writes,
    members.map((_, i) => 'playback 9 ' + i),
  )
  const invalid = new Playback(assert.fail, assert.fail, () => {}, trial, 5)
  invalid.start([screen, extra], assert.fail, 5)
  assert.equal(invalid.phase, undefined)
  for (const m of members) m.reply('playing')
  for (const i of [2, 0, 4, 1, 3]) {
    assert.equal(child.stdin.writableEnded, false)
    members[i].stop()
    members[i].reply('playbackend')
  }
  assert.ok(child.stdin.writableEnded)
  child.emit('close')
})
