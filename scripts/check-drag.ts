import { fileTarget } from '../src/drop.ts'
import { app, ipcMain, screen } from 'electron'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { Control } from '../src/edge.ts'
import { sides } from '../src/input.ts'
import { identity, Link } from '../src/link.ts'

// Run the production probe and recognition path without starting discovery or opening a socket.
app
  .whenReady()
  .then(async () => {
    if (process.argv.includes('--check-target')) {
      const target = fileTarget(false)
      const { w } = target
      const wc = w.webContents
      await once(wc, 'did-stop-loading')
      assert.equal(target.accepts(wc), false)
      const { x, y, width } = screen.getPrimaryDisplay().workArea
      const zone = { x: x + width - 168, y: y + 100, width: 168, height: 84 }
      target.update(zone)
      await wait(250)
      assert.ok(target.accepts(wc))
      assert.equal(w.isFocused(), false)
      assert.match(await wc.executeJavaScript('document.body.innerText'), /To Windows PC/)
      target.update(undefined, true)
      assert.ok(target.accepts(wc))
      await wait(350)
      assert.equal(target.accepts(wc), false)
      target.update(zone)
      target.update()
      assert.equal(target.accepts(wc), false)
      console.log(
        'Verified file target visibility, release grace period and immediate cancellation',
      )
      app.exit(0)
      return
    }
    const side = sides.find((s) => process.argv.includes(s))
    if (!side) {
      console.error('Choose an edge, e.g. npm run drag -- right')
      return app.exit(2)
    }
    const link = new Link(await identity(), true)
    link.online = true
    const control = new Control(link)
    let pressed = false
    const detect = control.detect.bind(control)
    control.detect = (sample) => {
      if (sample[2] && !pressed) {
        pressed = true
        console.log('Primary button detected')
      }
      detect(sample)
    }
    control.side = side
    if (process.argv.includes('--files')) {
      const target = fileTarget(process.platform === 'win32')
      control.fileDrag = true
      control.peerDisplay = { ...control.bounds, scale: 1, side, alignment: 'full' }
      control.dropZone = target.update
      ipcMain.on('drop', ({ sender }, paths) => {
        if (!target.accepts(sender)) return
        if (
          !Array.isArray(paths) ||
          !paths.length ||
          !paths.every((p) => typeof p === 'string' && p.length)
        )
          return app.exit(1)
        console.log('Native file drop received. No files opened or shared.')
        app.exit(0)
      })
      console.log(
        'Drag a disposable file to the',
        side,
        'edge. Wait for Release to offer, then release. No network.',
      )
      setTimeout(() => app.exit(1), 180000)
      return
    }
    control.shareDrag = true
    control.offer = () => {
      console.log('Window drop detected. Nothing shared.')
      app.exit(0)
    }
    control.warn = (message) => {
      console.error(message)
      app.exit(2)
    }
    console.log(
      'Within 30 seconds, drag a disposable window by its title bar to the',
      side,
      'edge of the primary display and release. No capture or remote input.',
    )
    setTimeout(() => {
      console.error(
        pressed
          ? 'No matching window drop. Check snapping and edge selection.'
          : 'No primary button detected. Try a physical mouse or trackpad.',
      )
      app.exit(1)
    }, 30000)
  })
  .catch((error) => {
    console.error(error)
    app.exit(2)
  })
