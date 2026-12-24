import assert from 'node:assert/strict'
import { app } from 'electron'
import { Control } from '../src/edge.ts'
import { command } from '../src/input.ts'
import { identity, Link } from '../src/link.ts'
import { mac } from '../src/media.ts'

// Exercise the system pointer only on disposable hosted desktops. No network.
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.SPAN_TEST_RUNNER !== 'github-hosted')
  throw new Error('Requires a disposable GitHub-hosted runner')

process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
app.whenReady().then(async () => {
  const link = new Link(await identity(), true)
  const control = new Control(link)
  const b = control.bounds
  control.allow = true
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
        app.exit(0)
      }
    }
    return true
  }
  control.warn = (message) => {
    throw new Error(message)
  }
  setTimeout(() => {
    console.error('Controller stalled after', moves, 'moves')
    app.exit(1)
  }, 10000)
  const edge = { x: mac ? b.x + b.width - 1 : b.x, y: b.y + Math.floor(b.height / 2) }
  for (let i = 0; i < 8; i++) control.cross(edge, false)
})
