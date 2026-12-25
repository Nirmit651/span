const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { writeFileSync, mkdirSync } = require('node:fs')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
app
  .whenReady()
  .then(async () => {
    if (process.platform === 'darwin') app.dock.hide()
    const w = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, backgroundThrottling: false },
    })
    const wc = w.webContents
    const read = (expr) => wc.executeJavaScript(expr)
    const snap = async (name) => {
      if (!process.argv.includes('--preview')) return
      mkdirSync('out', { recursive: true })
      const shot = await wc.capturePage()
      writeFileSync('out/' + name + '.png', shot.resize({ width: w.getContentSize()[0] }).toPNG())
    }
    for (const [width, height] of [
      [1440, 930],
      [390, 844],
      [320, 678],
      [768, 960],
      [1280, 720],
    ]) {
      w.setContentSize(width, height)
      await w.loadFile(resolve('site/index.html'))
      await read('document.getAnimations().forEach(a=>a.finish())')
      await wait(200)
      // Persistent scrollbars reduce the space available for page content.
      assert.equal(
        await read('document.documentElement.scrollWidth - document.documentElement.clientWidth'),
        0,
      )
      assert.ok(await read('Array.from(document.images).every(i=>i.naturalWidth>0)'))
      assert.ok(
        await read(
          'Array.from(document.links).every(a=>a.hash && a.getAttribute("href").startsWith("#") ? !!document.querySelector(a.hash) : a.href.startsWith("https://github.com/Nirmit651/span"))',
        ),
      )
      console.log(
        width,
        await read('Math.round(document.querySelector("#demo").getBoundingClientRect().bottom)'),
      )
      await snap('site-' + width)
      if (width === 1440 && process.argv.includes('--preview')) {
        for (const id of ['features', 'setup', 'faq', 'download', 'top']) {
          await read('document.getElementById("' + id + '").scrollIntoView({behavior:"instant"})')
          await wait(140)
          if (id !== 'top') await snap('site-' + id)
        }
      }
      await read('document.querySelector("#try").click()')
      assert.match(await read('document.querySelector("#result").textContent'), /Windows/)
      await read('document.getAnimations().forEach(a=>a.finish())')
      await wait(180)
      const [x, y] = await read(
        '(()=>{const r=document.querySelector("#photo").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()',
      )
      for (const [type, px] of [
        ['mouseDown', x],
        ['mouseMove', Math.round(width * 0.3)],
        ['mouseUp', Math.round(width * 0.3)],
      ]) {
        wc.sendInputEvent({
          type,
          x: px,
          y,
          button: 'left',
          clickCount: 1,
          modifiers: type === 'mouseUp' ? [] : ['leftButtonDown'],
        })
        await wait(55)
      }
      assert.match(await read('document.querySelector("#result").textContent'), /Mac/)
      await read('document.querySelector("#photo").focus()')
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Right' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Right' })
      await wait(80)
      assert.match(await read('document.querySelector("#result").textContent'), /Windows/)
      await read('document.querySelector("summary").click()')
      assert.ok(await read('document.querySelector("details").open'))
      console.log('Passed', width, height)
    }
    app.exit(0)
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
