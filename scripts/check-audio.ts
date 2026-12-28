// A generated tone through the real tab panel, socket, IPC and sender. No LAN, microphone or desktop capture.
import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { AudioPackets } from '../src/audio.ts'
import { tabBridge } from '../src/tab-audio.ts'
import { appTrack } from '../ui/app-audio.ts'

if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app
  .whenReady()
  .then(async () => {
    const hidden = (sender = false) =>
      new BrowserWindow({
        show: false,
        focusable: false,
        webPreferences: {
          backgroundThrottling: !sender,
          sandbox: true,
          preload: sender ? join(__dirname, 'preload.cjs') : undefined,
        },
      }).webContents
    const sender = hidden(true)
    const panel = hidden()
    await sender.loadFile(join(__dirname, 'media.html'))
    // Inspect the generated track directly. A second worklet would change the graph's clock.
    await sender.executeJavaScript(
      `(async()=>{
    const pipe = await (${appTrack.toString()})()
    const reader = new MediaStreamTrackProcessor({track:pipe.track,maxBufferSize:32}).readable.getReader()
    const stats=window.stats={writes:0, rejected:0, samples:0, gaps:0, silentMs:0, jumps:0, maxArrivalMs:0}
    let at,previous=0,zero=0,started=false
    window.span.listen((op,bytes)=>{
      if (op!=='testPCM') return
      if (pipe.write(bytes)===undefined) stats.rejected++
      stats.writes++
      window.span.send('testAck')
    })
    async function measure(){
      for(;;) {
        const {done,value}=await reader.read()
        if (done) return
        const now=performance.now()
        if (at) stats.maxArrivalMs=Math.max(stats.maxArrivalMs,Math.round(now-at))
        at=now
        const channel=new Float32Array(value.numberOfFrames)
        value.copyTo(channel,{format:'f32-planar',planeIndex:0})
        value.close()
        for(const s of channel){
          started ||= Math.abs(s)>.03
          if(!started) continue
          stats.samples++
          if(Math.abs(s-previous)>.11) stats.jumps++
          previous=s
          zero=Math.abs(s)<.001?zero+1:0
          if(zero===48) stats.gaps++
          if(zero && zero%48===0) stats.silentMs++
        }
      }
    }
    measure().catch(e=>stats.error=e.message)
  })()`,
      true,
    )

    const packets = new AudioPackets()
    // Repeat an 80 ms main-thread delay without blocking the test runner.
    const burst = process.argv.includes('--burst')
    const pending: Buffer[] = []
    ipcMain.on('send', (event, op) => {
      if (event.sender === sender && op === 'testAck') packets.ack()
    })
    let received = 0,
      sent = 0,
      previous = 0,
      jumps = 0,
      at = 0,
      maxGapMs = 0,
      quiet = 0,
      started = false
    let address = ''
    const close = tabBridge(
      __dirname,
      (url) => {
        address = url
      },
      (data) => {
        const now = performance.now()
        if (at) maxGapMs = Math.max(maxGapMs, Math.round(now - at))
        at = now
        let peak = 0
        for (let i = 0; i < 960; i++) {
          const s = data.readInt16LE(i * 4) / 32768
          if (Math.abs(s - previous) > 0.11) jumps++
          peak = Math.max(peak, Math.abs(s))
          previous = s
        }
        started ||= peak > 0.03
        if (started && peak < 0.001) quiet++
        received++
        pending.push(data)
        if (burst && received % 25 >= 21) return
        for (const packet of pending)
          packets.push(packet, (bytes) => {
            sent++
            sender.send('update', 'testPCM', new Uint8Array(bytes))
          })
        pending.length = 0
      },
      () => {},
    )
    while (!address) await wait(10)
    await panel.loadURL(address)
    while (!(await panel.executeJavaScript("!!document.querySelector('button')"))) await wait(50)

    const source = hidden()
    await source.loadURL('about:blank')
    panel.session.setDisplayMediaRequestHandler((req, cb) => {
      if (req.frame !== panel.mainFrame) return cb(null)
      cb({ audio: source.mainFrame, video: source.mainFrame, enableLocalEcho: false })
    })
    // Select only the disposable test frame. Wait for the real panel to confirm
    // tab capture and local suppression before generating any sound.
    await panel.executeJavaScript(
      `(async()=>{
      const get=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getDisplayMedia=async options=>{
        const stream=await get(options)
        window.sampleRate=stream.getAudioTracks()[0]?.getSettings().sampleRate
        return stream
      }
      document.querySelector('button').click()
    })()`,
      true,
    )
    while (!received) await wait(20)
    console.log('Captured tab sample rate', await panel.executeJavaScript('window.sampleRate'))
    await source.executeJavaScript(
      `(async()=>{
      const context=window.source=new AudioContext({sampleRate:48000})
      await context.resume()
      const tone=context.createOscillator(),gain=context.createGain()
      gain.gain.value=0
      gain.gain.setValueAtTime(0,context.currentTime+.1)
      gain.gain.linearRampToValueAtTime(.25,context.currentTime+.12)
      tone.frequency.value=443
      tone.connect(gain).connect(context.destination)
      tone.start()
      tone.stop(context.currentTime+16.5)
    })()`,
      true,
    )
    let output
    for (let i = 0; i < 4; i++) {
      await wait(4000)
      output = await sender.executeJavaScript('window.stats')
      console.log(JSON.stringify({ received, sent, quiet, maxGapMs, jumps, output }))
    }
    source.close()
    close()
    app.exit(
      output.samples > 680000 &&
        !output.error &&
        !output.rejected &&
        output.gaps === 0 &&
        output.jumps === 0 &&
        sent + pending.length === received
        ? 0
        : 1,
    )
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
setTimeout(() => app.exit(2), 30000)
