import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { PassThrough } from 'node:stream'

function mockHelper(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const createHelper = () =>
    Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: t.mock.fn(),
    })
  // Exercise the real line reader and exit listeners without a child process or desktop.
  globalThis.__dirname = '.'
  globalThis.fixtureHelper = t.mock.fn(createHelper)
  const hooks = registerHooks({
    resolve(name, context, next) {
      const source = {
        electron:
          'export const screen = { getPrimaryDisplay: () => ({ id: 1 }) }, BrowserWindow = {}',
        './media.ts': 'export const mac = false, panel = null',
        'node:child_process': 'export const spawn = (...args) => globalThis.fixtureHelper(...args)',
      }[name]
      if (source)
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
      return next(name, context)
    },
  })
  t.after(() => {
    hooks.deregister()
    delete globalThis.__dirname
    delete globalThis.fixtureHelper
  })
  return globalThis.fixtureHelper.mock
}
test('only start on request, retire on idle, fail closed on exit and ignore stale events', async (t) => {
  const spawn = mockHelper(t)
  const { Control } = await import('../src/edge.ts')
  const link = { enabled: true, disconnect: t.mock.fn(), send: () => false }
  const control = new Control(link)
  assert.equal(spawn.callCount(), 0)
  control.start()
  control.start()
  assert.equal(spawn.callCount(), 1)
  const previous = spawn.calls[0].result
  control.disconnect()
  assert.equal(previous.stdin.read().toString(), 'idle\n')
  previous.stdout.write('idle\n')
  assert.equal(previous.stdin.writableEnded, true)
  control.start()
  const helper = spawn.calls[1].result
  const selection = t.mock.method(control, 'fileClipboard')
  helper.stdout.write('filesfailed\n')
  assert.deepEqual(
    selection.mock.calls.map((c) => c.arguments),
    [[]],
  )
  previous.emit('exit', 0)
  assert.equal(control.failed, false)
  helper.stdout.write('permission\n')
  assert.equal(link.enabled, true)
  helper.stdout.write('available\n')
  assert.equal(control.available, true)
  control.receiving = control.allow = control.fileDrag = control.shareDrag = true
  helper.emit('exit', 1)
  helper.stdout.write('available\n')
  helper.stdin.emit('error', new Error('pipe closed'))
  control.write('probe')
  control.start()
  assert.equal(spawn.callCount(), 2)
  assert.equal(helper.stdin.read().toString(), 'reset\n')
  assert.equal(link.disconnect.mock.callCount(), 1)
  assert.equal(link.enabled, false)
  assert.equal(control.failed, true)
  for (const flag of ['available', 'receiving', 'allow', 'fileDrag', 'shareDrag'])
    assert.equal(control[flag], false, flag)
})

test('only one edge probe is pending and late replies cannot replay a queued click', async (t) => {
  const spawn = mockHelper(t)
  const { Control } = await import('../src/edge.ts')
  let now = 5
  t.mock.method(performance, 'now', () => now)
  const link = { online: true, send: t.mock.fn() }
  const control = new Control(link)
  control.start()
  const helper = spawn.calls[0].result
  control.fileDrag = true
  control.detect = t.mock.fn()
  const writes = t.mock.method(control, 'write')
  t.mock.timers.tick(160)
  assert.equal(helper.stdin.read().toString(), 'probe\n')
  now += 160
  helper.stdout.write('probe 0 0 0 0 0 0 0 0\n')
  assert.equal(control.detect.mock.callCount(), 0)
  t.mock.timers.tick(16)
  helper.stdout.write('probe failed\n')
  assert.equal(control.detect.mock.callCount(), 0)
  t.mock.timers.tick(16)
  helper.stdout.write('probe 1 1 0 0 0 0 0 0\n')
  assert.equal(control.detect.mock.callCount(), 1)
  control.portal = { isDestroyed: () => true }
  control.tracking = {
    id: 5,
    pendingSince: now,
    stop: t.mock.fn(),
    actions: [{ type: 'down', button: 0 }],
  }
  now += 501
  helper.stdout.write('motion 5 12 0\n')
  assert.equal(control.portal, undefined)
  assert.deepEqual(
    link.send.mock.calls.map((c) => c.arguments),
    [['leave']],
  )
  assert.deepEqual(
    writes.mock.calls.map((c) => c.arguments[0]),
    ['probe', 'probe', 'probe', 'reset'],
  )
  control.stop()
})

test('moving app sound requests a graceful route restore and rejects late packets', async (t) => {
  const spawn = mockHelper(t)
  const { appAudio } = await import('../src/audio.ts')
  const wc = { send: t.mock.fn(), isDestroyed: () => false }
  const pipe = appAudio(wc, 42, 1, true)
  assert.deepEqual(spawn.calls[0].arguments[1], ['--move-audio', '42'])
  const helper = spawn.calls[0].result
  helper.stderr.write('ready\n')
  helper.stdout.write(Buffer.alloc(17 * 3840))
  assert.equal(wc.send.mock.callCount(), 17, 'keep all of a 340 ms batch')
  wc.send.mock.resetCalls()
  pipe.close()
  assert.ok(helper.stdin.writableEnded)
  helper.stdout.write(Buffer.alloc(3840))
  helper.emit('exit', 0)
  t.mock.timers.tick(7000)
  assert.equal(helper.kill.mock.callCount(), 0)
  assert.equal(wc.send.mock.callCount(), 0)
})

test('audio accepts a fragmented readiness line and rejects a misleading substring', async (t) => {
  const spawn = mockHelper(t)
  const { appAudio } = await import('../src/audio.ts')
  const wc = { isDestroyed: () => false, send: t.mock.fn() }
  const pipe = appAudio(wc, 11, 1)
  const first = spawn.calls[0].result
  first.stderr.write('re')
  first.stderr.write('ady\r')
  first.stderr.write('\n')
  t.mock.timers.tick(6100)
  assert.equal(wc.send.mock.callCount(), 0)
  assert.equal(first.kill.mock.callCount(), 0)
  pipe.close()
  appAudio(wc, 12, 2)
  first.stdout.write(Buffer.alloc(3840))
  first.emit('exit', 0)
  assert.equal(wc.send.mock.callCount(), 0)
  spawn.calls[1].result.stderr.write('not ready\n')
  t.mock.timers.tick(6100)
  assert.deepEqual(wc.send.mock.calls[0].arguments, ['update', 'audioFailed', 2])
})
test('clipboard revision replies cannot cross sessions or outlive the helper', async (t) => {
  const spawn = mockHelper(t)
  const { Control } = await import('../src/edge.ts')
  const control = new Control({ online: true })
  control.start()
  const helper = spawn.calls[0].result
  const previous = control.clipboardVersion()
  const retired = assert.rejects(previous)
  assert.equal(helper.stdin.read().toString(), 'clipversion 1\n')
  const next = control.clipboardVersion()
  assert.equal(helper.stdin.read().toString(), 'clipversion 2\n')
  helper.stdout.write('clipversion 1 14\nclipversion 2 19\n')
  assert.equal(await next, 19)
  await retired
  const missing = assert.rejects(control.clipboardVersion())
  control.stop()
  await missing
})
