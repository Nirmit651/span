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
