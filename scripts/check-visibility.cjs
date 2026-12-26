// Local moving test page, with Chromium's normal background throttling.
// No discovery, capture, OS input, microphone, or other app's windows.
const { app, BrowserWindow, screen } = require('electron')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const assert = require('node:assert/strict')
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app
  .whenReady()
  .then(async () => {
    const { bounds, workArea } = screen
      .getAllDisplays()
      .reduce((a, b) => (a.bounds.x + a.bounds.width >= b.bounds.x + b.bounds.width ? a : b))
    const w = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 640,
      height: 420,
      webPreferences: { backgroundThrottling: true, sandbox: true },
    })
    w.setIgnoreMouseEvents(true)
    const wc = w.webContents
    wc.setAudioMuted(true)
    await w.loadFile(join(__dirname, 'browser-test.html'))
    await wc.executeJavaScript(`
    window.presented=0
    video.requestVideoFrameCallback(function count(){
      window.presented++
      video.requestVideoFrameCallback(count)
    })
    true
  `)
    let mask
    async function sample(name, area, width, height, cover = false) {
      const x = area.x + area.width - width,
        y = area.y + area.height - height
      w.setPosition(x, y, false)
      if (!w.isVisible()) w.showInactive()
      await wait(160)
      w.setPosition(x, y, false)
      if (cover) {
        const x = bounds.x + bounds.width - 80
        const y = workArea.y + workArea.height - 110
        mask = new BrowserWindow({
          frame: false,
          show: false,
          focusable: false,
          skipTaskbar: true,
          backgroundColor: '#16332f',
          width: 120,
          height: 280,
          x,
          y,
        })
        mask.setIgnoreMouseEvents(true)
        mask.showInactive()
        await wait(160)
        mask.setPosition(x, y)
      }
      await wait(900)
      const initial = await wc.executeJavaScript('window.presented')
      await wait(2000)
      const result = await wc.executeJavaScript(
        '({visibility:document.visibilityState,frames:window.presented})',
      )
      const actual = w.getBounds()

      // macOS can push the old single-pixel position above the Dock.
      assert.ok(
        Math.abs(actual.x - x) <= 2 && (height === 1 || Math.abs(actual.y - y) <= 2),
        'OS constrained ' + name + ' placement: ' + (actual.x - x) + ', ' + (actual.y - y),
      )
      result.frames -= initial
      console.log(
        name,
        result,
        'inset',
        area.x + area.width - actual.x,
        area.y + area.height - actual.y,
      )
      return result
    }
    await sample('Single pixel', bounds, 1, 1)
    const covered = await sample('Covered corner', bounds, 1, 1, true)
    const result = await sample('Work area strip', workArea, 8, 180)
    mask.destroy()
    w.destroy()
    assert.equal(covered.visibility, 'hidden')
    assert.ok(covered.frames <= 1)
    assert.equal(result.visibility, 'visible')
    assert.ok(result.frames >= 20)
    app.exit(0)
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
setTimeout(() => app.exit(2), 15000)
