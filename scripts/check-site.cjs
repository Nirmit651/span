const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { writeFileSync, mkdirSync } = require('node:fs')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
async function checkFeatures(read, snap, width) {
  const reduced = await read('matchMedia("(prefers-reduced-motion: reduce)").matches')
  if (process.argv.includes('--force-prefers-reduced-motion')) assert.ok(reduced)
  assert.deepEqual(
    await read(`Array.from(document.querySelectorAll('#features article'), article => {
    const scene = article.querySelector('.scene')
    return scene.offsetWidth && scene.offsetHeight && article.id
  })`),
    ['windows', 'mouse', 'clipboard', 'pairing'],
  )
  const end = {
    windows:
      'document.querySelector(".player").getBoundingClientRect().left > document.querySelector(".screen").getBoundingClientRect().right',
    mouse: 'document.querySelector(".typing").clientWidth > 0',
    clipboard: 'getComputedStyle(document.querySelector(".paste")).opacity === "1"',
    pairing: 'getComputedStyle(document.querySelector(".secure")).opacity === "1"',
  }
  for (const id of [...Object.keys(end), 'windows']) {
    const scene = `document.querySelector("#${id} .scene")`
    await read(scene + '.scrollIntoView({block:"center",behavior:"instant"})')
    const animations = scene + '.getAnimations({subtree:true})'
    if (reduced) {
      assert.ok(await read(animations + '.every(a=>a.playState==="finished")'))
    } else {
      const playing = animations + '.some(a=>a.playState==="running" && a.currentTime>0)'
      for (let i = 0; i < 30 && !(await read(playing)); i++) await wait(50)
      assert.ok(await read(playing), 'scroll to ' + id)
      await read(animations + '.forEach(a=>a.finish())')
    }
    assert.ok(await read(end[id]), id)
    if (process.argv.includes('--preview') && (width === 1440 || width === 390)) {
      await wait(150)
      await snap('feature-' + id + '-' + width)
    }
  }
  assert.equal(
    await read('document.documentElement.scrollWidth - document.documentElement.clientWidth'),
    0,
  )
}
app.on('window-all-closed', () => {})
app
  .whenReady()
  .then(async () => {
    if (process.platform === 'darwin') app.dock.hide()
    for (const [width, height] of [
      [1440, 930],
      [390, 844],
      [320, 678],
      [768, 960],
      [1280, 720],
    ]) {
      const w = new BrowserWindow({
        show: false,
        frame: false,
        width,
        height,
        webPreferences: { sandbox: true, backgroundThrottling: false },
      })
      const wc = w.webContents
      const read = (expr) => wc.executeJavaScript(expr)
      // A newly created hidden macOS surface may not have a composited frame yet.
      const capture = async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            const image = await wc.capturePage()
            assert.ok(!image.isEmpty(), 'empty screenshot at width ' + width)
            return image
          } catch (error) {
            if (error.message !== 'UnknownVizError' || attempt >= 2) throw error
            console.warn('Waiting for a frame at width', width)
            await wait(150)
          }
        }
      }
      const snap = async (name) => {
        if (!process.argv.includes('--preview')) return
        mkdirSync('out', { recursive: true })
        const shot = await capture()
        writeFileSync('out/' + name + '.png', shot.resize({ width: w.getContentSize()[0] }).toPNG())
      }
      await w.loadFile(resolve('site/index.html'))
      await wc.insertCSS(
        '* { animation: none !important; transition: none !important; scroll-behavior: auto !important; }',
      )
      await capture()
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
      assert.equal(await read('window.innerWidth'), width)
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
      await read(
        'document.querySelector("#photo").scrollIntoView({block:"center",behavior:"instant"})',
      )
      await capture()
      const [x, y, left] = await read(`(() => {
        const photo = document.querySelector('#photo')
        const r = photo.getBoundingClientRect()
        const x = Math.round(r.x+r.width/2), y = Math.round(r.y+r.height/2)
        if (!photo.contains(document.elementFromPoint(x,y))) throw Error('Photo is not reachable')
        const mac = document.querySelector('.mac').getBoundingClientRect()
        return [x, y, Math.round(mac.x+mac.width/2)]
      })()`)
      for (const [type, px] of [
        ['mouseMove', x],
        ['mouseDown', x],
        ['mouseMove', left],
        ['mouseUp', left],
      ]) {
        wc.sendInputEvent({
          type,
          x: px,
          y,
          button: 'left',
          clickCount: 1,
          modifiers:
            type === 'mouseUp' || (type === 'mouseMove' && px === x) ? [] : ['leftButtonDown'],
        })
        await wait(55)
      }
      assert.match(await read('document.querySelector("#result").textContent'), /Mac/)
      await read('document.querySelector("#photo").focus()')
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Right' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Right' })
      await wait(80)
      assert.match(await read('document.querySelector("#result").textContent'), /Windows/)
      await checkFeatures(read, snap, width)
      await read('document.querySelector("summary").click()')
      assert.ok(await read('document.querySelector("details").open'))
      console.log('Passed', width, height)
      w.destroy()
    }
    app.exit(0)
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
