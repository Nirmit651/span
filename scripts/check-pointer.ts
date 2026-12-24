import assert from 'node:assert/strict'
import { app } from 'electron'
import { Control } from '../src/edge.ts'
import { command } from '../src/input.ts'
import { identity, Link } from '../src/link.ts'
import { mac } from '../src/media.ts'

// Time the real Electron receiver, stopping at the helper pipe so no test
// button can reach the OS. This excludes transport and display latency.
async function checkReceiver(control: Control) {
  const commands: string[] = []
  const arrival = performance.now()
  await new Promise<void>((resolve) => {
    control.write = (cmd) => {
      commands.push(cmd)
      if (cmd === 'move 0.5 0.5 0') resolve()
    }
    control.receive('enter', { x: 0, y: 0.5 })
    for (let n = 1; n <= 8; n++)
      control.receive('desktop', { type: 'move', button: 0, x: n / 16, y: 0.5 })
  })
  console.log('Receiver burst completion (ms)', Math.round(performance.now() - arrival))
  assert.deepEqual(commands.slice(2), [
    'move 0.125 0.5 0',
    'move 0.25 0.5 0',
    'move 0.375 0.5 0',
    'move 0.5 0.5 0',
  ])
  const point = { x: 1, y: 0.5, button: 0 }
  control.receive('desktop', { ...point, type: 'move' })
  control.receive('desktop', { ...point, type: 'down' })
  control.receive('desktop', { ...point, type: 'move', x: 0 })
  control.receive('leave', undefined)
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.deepEqual(commands.slice(6), ['move 1 0.5 0', 'down 1 0.5 0', 'reset'])
}

// Closing the controller must not quit Electron before the receiver checks run.
app.on('window-all-closed', () => {})
process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
app.whenReady().then(async () => {
  const link = new Link(await identity(), true)
  const control = new Control(link)
  const b = control.bounds
  control.allow = true
  const finish = () =>
    checkReceiver(control).then(
      () => {
        console.log('Verified receiver pacing, click order and cancellation')
        app.exit(0)
      },
      (error) => {
        console.error(error)
        app.exit(1)
      },
    )
  setTimeout(() => {
    console.error('Pointer check timed out')
    app.exit(1)
  }, 10000)
  if (process.argv.includes('--receiver-only')) return finish()
  // Exercise the system pointer only on disposable hosted desktops. No network.
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.SPAN_TEST_RUNNER !== 'github-hosted') {
    console.error('Local runs require --receiver-only')
    return app.exit(2)
  }
  control.remote = { x: 0, y: 0, width: mac ? 2560 : 1512, height: mac ? 1440 : 982 }
  const steps = [40, 80, 120, 200]
  let moves = 0
  const advance = () => {
    const panel = control.portal!.getContentBounds()
    control.warp({
      x: Math.round(panel.x + panel.width / 2) + (mac ? 1 : -1) * steps[moves % 4],
      y: Math.round(panel.y + panel.height / 2),
    })
  }
  link.send = (op, data) => {
    if (op === 'enter') setImmediate(advance)
    if (op === 'desktop') {
      const packet = JSON.parse(JSON.stringify(data))
      assert.match(command(packet, mac, !mac) ?? '', /^move /)
      const travel = (mac ? packet.x : 1 - packet.x) * b.width
      assert.ok(Math.abs(travel - (moves < 4 ? 0 : 200) - steps[moves % 4]) < 2, String(travel))
      if (++moves < 8) setImmediate(advance)
      else {
        control.forward({ type: 'reset' })
        assert.equal(control.portal, undefined)
        console.log('Controller forwarded 400 logical pixels in eight moves without a click')
        void finish()
      }
    }
    return true
  }
  control.warn = (message) => {
    throw new Error(message)
  }
  const edge = { x: mac ? b.x + b.width - 1 : b.x, y: b.y + Math.floor(b.height / 2) }
  for (let i = 0; i < 8; i++) control.cross(edge, false)
})
