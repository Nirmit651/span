const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app
  .whenReady()
  .then(async () => {
    const w = new BrowserWindow({
      show: false,
      focusable: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    })
    const wc = w.webContents
    wc.setAudioMuted(true)
    await w.loadFile(join(__dirname, 'browser-test.html'))
    const run = (s) => wc.executeJavaScript(s, true)
    async function until(condition) {
      for (let i = 0; i < 200; i++) {
        if (await run(condition)) return
        await wait(50)
      }
      assert.fail('Timed out waiting for ' + condition)
    }
    await until('!video.paused')
    assert.equal(await run('audio===undefined'), true)
    await run('sound.click()')
    await until('count>0')
    await run('video.click()')
    await until('video.paused && count===0 && audio===undefined && sound.disabled && clicks===1')
    await run('video.click()')
    await until('!video.paused && !sound.disabled')
    await run('sound.click()')
    await until('count===5')
    await until('audio===undefined')
    assert.equal(await run('clicks===2 && keys===0 && !video.paused'), true)
    console.log('Verified silent startup, pause cancellation and five markers in a muted renderer')
    app.exit(0)
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
setTimeout(() => app.exit(2), 30000)
