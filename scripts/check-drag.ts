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
    const link = new Link(await identity(), true)
    const control = new Control(link)
    control.warn = (message) => {
      console.error(message)
      app.exit(2)
    }
    if (process.argv.includes('--check-target')) {
      const windows = process.platform === 'win32'
      const target = fileTarget(windows)
      const { w } = target
      const wc = w.webContents
      await once(wc, 'did-stop-loading')
      assert.equal(target.accepts(wc), false)
      control.fileDrag = true
      control.peerDisplay = { ...control.bounds, scale: 1, side: control.side, alignment: 'full' }
      control.dropZone = target.update
      const { x, y, width, height } = control.bounds
      const sample = (offset: number, down: number) => {
        const dip = { x: x + offset, y: y + Math.floor(height / 2) }
        const p = windows ? screen.dipToScreenPoint(dip) : dip
        // Enable the recognizer only for this sample, never the polling interval.
        link.online = true
        control.detect([p.x, p.y, down, 0, 0, 0, 0, 0])
        link.online = false
      }
      const start = Math.floor(width / 2)
      const edge = windows ? 8 : width - 8
      sample(start, 1)
      sample(edge, 1)
      await wait(250)
      assert.ok(target.accepts(wc))
      assert.equal(w.isFocused(), false)
      assert.match(
        await wc.executeJavaScript('document.body.innerText'),
        windows ? /To Mac/ : /To Windows PC/,
      )
      // Renderer feedback only. A synthetic File cannot prove native path delivery.
      assert.deepEqual(
        await wc.executeJavaScript(`(() => {
          const dataTransfer = new DataTransfer()
          const label = () => {
            window.dispatchEvent(new DragEvent('dragover', { dataTransfer, cancelable: true }))
            return document.querySelector('strong').textContent
          }
          dataTransfer.setData('text/plain', 'local test')
          const first = label()
          dataTransfer.items.add(new File(['test'], 'sample.txt'))
          return [first, label()]
        })()`),
        ['Files only', 'Release to offer'],
      )
      sample(edge, 0)
      assert.ok(target.accepts(wc))
      await wait(350)
      assert.equal(target.accepts(wc), false)
      sample(start, 1)
      sample(edge, 1)
      assert.ok(target.accepts(wc))
      sample(start, 1)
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
    link.online = true
    let pressed = false
    let responding = false
    const detect = control.detect.bind(control)
    control.detect = (sample) => {
      if (!responding) {
        responding = true
        console.log('Native pointer probe ready')
      }
      if (sample[2] && !pressed) {
        pressed = true
        console.log('Primary button detected')
      }
      detect(sample)
    }
    control.side = side
    setTimeout(() => {
      if (!responding) {
        console.error('No response from the native pointer helper. Rebuild and retry.')
        app.exit(2)
      }
    }, 5000)
    if (process.argv.includes('--files')) {
      const target = fileTarget(process.platform === 'win32')
      let shown = false
      target.w.once('show', () => {
        shown = true
        console.log('File target shown')
      })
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
      setTimeout(() => {
        console.error(
          shown
            ? 'Target appeared but no file reached it. Move inside until Release to offer appears.'
            : pressed
              ? 'No target shown. Start farther from the selected edge of the primary display.'
              : 'No primary button detected. Try a physical mouse or trackpad.',
        )
        app.exit(1)
      }, 300000)
      return
    }
    control.shareDrag = true
    control.offer = () => {
      console.log('Window drop detected. Nothing shared.')
      app.exit(0)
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
