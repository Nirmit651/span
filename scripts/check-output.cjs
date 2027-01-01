// Exercise ordinary playback with all permissions denied. Intercept input
// and broad device queries before they can reach any hardware.
const { app, BrowserWindow, session } = require('electron')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app
  .whenReady()
  .then(async () => {
    for (const name of ['media.js', 'tab.js', 'desk.js', 'portal.js', 'drop.js']) {
      const script = readFileSync(join(__dirname, '../dist', name), 'utf8')
      assert.doesNotMatch(script, /\b(?:enumerateDevices|getUserMedia|devicechange)\b/i, name)
    }
    const w = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    })
    const wc = w.webContents
    const requested = []
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.setPermissionRequestHandler((_sender, permission, cb) => {
      requested.push(permission)
      cb(false)
    })
    await w.loadFile(join(__dirname, '../dist/fixture.html'))
    const source = buildSync({
      entryPoints: ['ui/sound.ts'],
      format: 'iife',
      globalName: 'routing',
      bundle: true,
      write: false,
    }).outputFiles[0].text
    const result = await wc.executeJavaScript(
      source +
        `
  (async()=>{
    document.body.replaceChildren()
    const video=document.createElement('video')
    video.muted=true
    const button=document.createElement('button')
    button.id='sound'
    const picker=document.createElement('select')
    picker.id='speaker'
    const settings=document.createElement('button')
    settings.id='outputSettings'
    document.body.append(video,button,picker,settings)
    let deviceCalls=0,opens=0
    Object.defineProperty(navigator,'mediaDevices',{get(){
      deviceCalls++
      throw Error('Unexpected device lookup')
    }})
    const context=new AudioContext({sinkId:{type:'none'}})
    const track=context.createMediaStreamDestination().stream.getAudioTracks()[0]
    const attach=routing.viewerSound(video,()=>{},()=>opens++)
    attach(track)
    if(button.hidden||settings.hidden===picker.hidden||opens)throw Error('Unexpected output controls')
    if(!settings.hidden)settings.click()
    if(opens!==Number(!settings.hidden))throw Error('Settings must require a click')
    attach()
    attach(track)
    await new Promise(resolve=>setTimeout(resolve,100))
    if(!video.muted||button.textContent!=='Unmute')throw Error('Mute was lost on restart')
    attach()
    track.stop()
    await context.close()
    return {deviceCalls,closed:picker.hidden&&button.hidden&&settings.hidden}
  })()`,
      true,
    )
    assert.ok(result.closed)
    assert.equal(result.deviceCalls, 0)
    assert.deepEqual(requested, [])
    console.log(
      'Verified default playback and restart without device lookups or permission requests',
    )
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
setTimeout(() => app.exit(2), 20000)
