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
  const write = control.write.bind(control)
  control.write = () => {}
  control.receive('enter', { x: 0, y: 0.5 })
  const times: number[] = []
  for (let i = 0; i <= 40; i++) {
    const x = (n: number) => (i % 2 ? 8 - n : n) / 16
    commands.length = 0
    const arrival = performance.now()
    await new Promise<void>((resolve) => {
      control.write = (cmd) => {
        if (cmd === 'pulse') return write(cmd)
        commands.push(cmd)
        if (cmd === 'move ' + x(8) + ' 0.5 0') resolve()
      }
      for (let n = 1; n <= 8; n++)
        control.receive('desktop', { type: 'move', button: 0, x: x(n), y: 0.5 })
    })
    const ms = Math.round(performance.now() - arrival)
    if (i) times.push(ms)
    else console.log('First burst (ms)', ms)
    assert.deepEqual(
      commands,
      (mac ? [1, 2, 3, 4, 5, 6, 7, 8] : [2, 4, 6, 8]).map((n) => 'move ' + x(n) + ' 0.5 0'),
    )
  }
  times.sort((a, b) => a - b)
  console.log('40 bursts (ms) p50 / p95 / max', times[19], times[37], times[39])
  commands.length = 0
  // Replay twelve samples delayed by Wi-Fi. Only timer pulses reach the OS helper.
  const started = performance.now()
  await new Promise<void>((resolve) => {
    control.write = (cmd) => {
      if (cmd === 'pulse') return write(cmd)
      commands.push(cmd)
      if (cmd === 'move 0.875 0.5 0') resolve()
    }
    for (let i = 1; i <= 12; i++)
      control.receive('desktop', { type: 'move', button: 0, x: 0.5 + i / 32, y: 0.5, interval: 8 })
  })
  console.log(
    '96 ms delayed motion, steps / ms',
    commands.length,
    Math.round(performance.now() - started),
  )
  let previous = 0.5
  for (const cmd of commands) {
    const x = Number(cmd.split(' ')[1])
    assert.ok(x > previous && x - previous <= 1 / 32 + 1e-9)
    previous = x
  }
  commands.length = 0
  const point = { x: 1, y: 0.5, button: 0 }
  control.receive('desktop', { ...point, type: 'move' })
  control.receive('desktop', { ...point, type: 'down' })
  control.receive('desktop', { ...point, type: 'move', x: 0 })
  control.receive('leave', undefined)
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.deepEqual(commands, ['move 1 0.5 0', 'down 1 0.5 0', 'reset'])
  // Settings must still have the timed burst after the user returns locally.
  assert.equal(control.pointerTiming?.samples, 12)
  control.receive('enter', { x: 0, y: 0.5 })
  assert.equal(control.pointerTiming?.samples, 0)
  // Measure just the time from arrival to the final fractional command.
  for (const pixels of [0.625, 1.625]) {
    const x = pixels / control.bounds.width
    const steps = (mac ? 2 : 1) * Math.ceil(pixels)
    times.length = 0
    for (let i = 0; i < 40; i++) {
      const from = i % 2 ? x : 0,
        to = x - from
      const fineStart = performance.now()
      commands.length = 0
      await new Promise<void>((resolve) => {
        control.write = (cmd) => {
          if (cmd === 'pulse') return write(cmd)
          commands.push(cmd)
          if (cmd === 'move ' + to + ' 0.5 0') resolve()
        }
        control.receive('desktop', { type: 'move', x: to, y: 0.5, button: 0, interval: 24 })
      })
      times.push(Math.round(performance.now() - fineStart))
      assert.equal(commands.length, steps)
      for (const [n, cmd] of commands.entries())
        assert.ok(
          Math.abs(Number(cmd.split(' ')[1]) - (from + ((to - from) * (n + 1)) / steps)) < 1e-12,
        )
    }
    times.sort((a, b) => a - b)
    console.log(
      pixels,
      'px, 40 fine corrections (ms) p50 / p95 / max',
      times[19],
      times[37],
      times[39],
    )
  }
  control.receive('leave', undefined)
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
  control.start()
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
        assert.equal(control.recenterTiming?.samples, 1)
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
  for (let i = 0; i <= 4; i++) control.cross(edge, false, i * 16)
})
