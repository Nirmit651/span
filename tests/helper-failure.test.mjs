import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { PassThrough } from 'node:stream'

test('an unexpected helper exit disconnects once and ignores late input and permission messages', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const helper = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
  })
  // Exercise the real line reader and exit listeners without a child process or desktop.
  globalThis.__dirname = '.'
  globalThis.fixtureHelper = helper
  const hooks = registerHooks({
    resolve(name, context, next) {
      const source = {
        electron:
          'export const screen = { getPrimaryDisplay: () => ({ id: 1 }) }, BrowserWindow = {}',
        './media.ts': 'export const mac = false, panel = null',
        'node:child_process': 'export const spawn = () => globalThis.fixtureHelper',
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
  const { Control } = await import('../src/edge.ts')
  const link = { enabled: true, disconnect: t.mock.fn(), send: () => false }
  const control = new Control(link)
  helper.stdout.write('permission\n')
  assert.equal(link.enabled, true)
  helper.stdout.write('available\n')
  assert.equal(control.available, true)
  control.receiving = control.allow = control.fileDrag = control.shareDrag = true
  helper.emit('exit', 1)
  helper.stdout.write('available\n')
  helper.stdin.emit('error', new Error('pipe closed'))
  control.write('probe')
  assert.equal(helper.stdin.readableLength, 0)
  assert.equal(link.disconnect.mock.callCount(), 1)
  assert.equal(link.enabled, false)
  assert.equal(control.failed, true)
  for (const flag of ['available', 'receiving', 'allow', 'fileDrag', 'shareDrag'])
    assert.equal(control[flag], false, flag)
})
