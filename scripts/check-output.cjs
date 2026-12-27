// Route a silent synthetic track. Do not request a microphone or change the
// system default. With no extra devices CI can only check the default state.
const { app, BrowserWindow, session } = require('electron')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const { join } = require('node:path')
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app
  .whenReady()
  .then(async () => {
    const w = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    })
    const wc = w.webContents
    const allow = (sender, permission) => sender === wc && permission === 'speaker-selection'
    session.defaultSession.setPermissionCheckHandler(allow)
    session.defaultSession.setPermissionRequestHandler((sender, permission, cb) =>
      cb(allow(sender, permission)),
    )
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
    document.body.append(video,button,picker)
    const context=new AudioContext({sinkId:{type:'none'}})
    const track=context.createMediaStreamDestination().stream.getAudioTracks()[0]
    let message=''
    const attach=routing.viewerSound(video,value=>message=value)
    attach(track)
    const wait=()=>new Promise(resolve=>setTimeout(resolve,50))
    for(let i=0;!picker.options.length&&i<80;i++)await wait()
    if(!picker.options.length)throw Error('Output enumeration did not finish')
    const outputs=Array.from(picker.options,o=>o.value).filter(Boolean)
    if(outputs.length){
      for(const id of [outputs[0],'']){
        picker.value=id
        await picker.onchange()
        await wait()
        if(!video.muted||picker.value!==id||!message.includes('Unmute'))throw Error('Output did not switch: '+message)
      }
    }
    attach()
    track.stop()
    await context.close()
    return {count:outputs.length,closed:picker.hidden&&button.hidden}
  })()`,
      true,
    )
    assert.ok(result.closed)
    console.log(
      result.count
        ? 'Verified explicit sink selection and return to default with a silent track'
        : 'Default output only. Explicit device switch skipped.',
    )
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
setTimeout(() => app.exit(2), 20000)
