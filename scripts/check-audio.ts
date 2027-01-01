// A generated tone through the real tab panel, socket, IPC and sender. No LAN, microphone or desktop capture.
import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { AudioPackets } from '../src/audio.ts'
import { tabBridge } from '../src/tab-audio.ts'
import { appTrack } from '../ui/app-audio.ts'
import { dueCaptureBlocks } from './capture-clock.ts'

const rounds = process.argv.includes('--soak') ? 75 : 4
const audioClock =
  process.argv.includes('--audio-clock') && process.argv.includes('--capture-burst')
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app
  .whenReady()
  .then(async () => {
    const hidden = (role: 'sender' | 'panel' | 'source') =>
      new BrowserWindow({
        show: false,
        paintWhenInitiallyHidden: role !== 'panel',
        focusable: false,
        webPreferences: {
          backgroundThrottling: role !== 'sender',
          sandbox: true,
          preload: role === 'sender' ? join(__dirname, 'preload.cjs') : undefined,
        },
      }).webContents
    const sender = hidden('sender')
    const panel = hidden('panel')
    await sender.loadFile(join(__dirname, 'media.html'))
    // Inspect the generated track directly. A second worklet would change the graph's clock.
    await sender.executeJavaScript(
      `(async()=>{
    const pipe = await (${appTrack.toString()})()
    pipe.clear(true)
    const reader = new MediaStreamTrackProcessor({track:pipe.track,maxBufferSize:32}).readable.getReader()
    const stats=window.stats={writes:0, rejected:0, samples:0, gaps:0, silentMs:0, jumps:0, maxArrivalMs:0, drains:0}
    let at,previous=0,zero=0,started=false
    let wake, previousWrite
    window.framesRead=0
    window.waitForAudio=target=>new Promise(resolve=>{
      wake=()=>{
        if (window.framesRead>=target) { wake=undefined; resolve(window.framesRead) }
      }
      wake()
    })
    window.span.listen((op,bytes)=>{
      if (op!=='testPCM') return
      if (previousWrite!==undefined)
        stats.maxWriteGapMs=Math.max(stats.maxWriteGapMs||0,(window.framesRead-previousWrite)/48)
      previousWrite=window.framesRead
      if (pipe.write(bytes)===undefined) stats.rejected++
      stats.writes++
      window.span.send('testAck')
    })
    async function measure(){
      for(;;) {
        const {done,value}=await reader.read()
        if (done) return
        window.framesRead+=value.numberOfFrames
        wake?.()
        stats.drains=pipe.drains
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

    const packets = new AudioPackets('tab')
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
      forwardedAt = 0,
      maxForwardGapMs = 0,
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
            if (forwardedAt)
              maxForwardGapMs = Math.max(maxForwardGapMs, Math.round(now - forwardedAt))
            forwardedAt = now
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

    const uneven = process.argv.includes('--capture-burst')
    const source = uneven ? undefined : hidden('source')
    if (!source) {
      const rate = process.argv.includes('--44100') ? 44100 : 48000
      await panel.executeJavaScript(
        `(async()=>{
          const rate=${rate},frames=rate/100
          const audio=new MediaStreamTrackGenerator({kind:'audio'})
          const video=document.createElement('canvas').captureStream(1).getVideoTracks()[0]
          audio.getSettings=()=>({suppressLocalAudioPlayback:true,sampleRate:rate,channelCount:2})
          video.getSettings=()=>({displaySurface:'browser'})
          navigator.mediaDevices.getDisplayMedia=async()=>new MediaStream([audio,video])
          document.querySelector('button').click()
          const writer=audio.writable.getWriter()
          let n=0
          window.deliver=async end=>{
            while (n<end) {
              const data=new Int16Array(2*frames)
              for (let i=0;i<frames;i++) {
                const sample=n*frames+i
                const gain=Math.min(1,Math.max(0,(sample-rate/2)/(2*frames)))
                data[2*i]=data[2*i+1]=Math.round(8000*gain*Math.sin(2*Math.PI*443*sample/rate))
              }
              await writer.write(new AudioData({format:'s16',sampleRate:rate,
                numberOfChannels:2,numberOfFrames:frames,timestamp:n*10000,data}))
              n++
            }
          }
        })()`,
        true,
      )
    } else {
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
            const {sampleRate,channelCount}=stream.getAudioTracks()[0].getSettings()
            window.capture={sampleRate,channelCount,visibility:document.visibilityState}
            return stream
          }
          document.querySelector('button').click()
        })()`,
        true,
      )
      while (!received) await wait(20)
      console.log('Captured tab', await panel.executeJavaScript('window.capture'))
      if (burst) {
        // The tab must keep supplying silence past the bridge's six-second timeout.
        await wait(6500)
        if (performance.now() - at > 200) throw Error('Silent capture stalled')
      }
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
          tone.stop(context.currentTime+${rounds * 4 + 0.5})
        })()`,
        true,
      )
    }
    // Some hosted Macs render only half a second of audio per wall second.
    // Drive the generated capture clock from actual output frames on those runners.
    const origin = audioClock ? await sender.executeJavaScript('window.framesRead') : 0
    const clock = performance.now()
    let output
    for (let i = 0; i < rounds; i++) {
      if (uneven) {
        const end = 400 * (i + 1)
        for (let n = 400 * i + 1; n <= end; n++) {
          if (dueCaptureBlocks(n) < n) continue
          if (audioClock) {
            const frames = await sender.executeJavaScript(
              'window.waitForAudio(' + (origin + n * 480) + ')',
            )
            // One renderer trip for all overdue blocks. deliver() still writes each in order.
            n = dueCaptureBlocks(Math.min(end, Math.floor((frames - origin) / 480)))
          } else {
            // A zero-delay timer can still cost a full Windows timer tick.
            const delay = clock + n * 10 - performance.now()
            if (delay > 0) await wait(delay)
          }
          await panel.executeJavaScript('deliver(' + n + ')')
        }
        if (i === rounds - 1) {
          // The last tick delivers a whole burst. Wait for every renderer write.
          const deadline = performance.now() + 250
          while (
            performance.now() < deadline &&
            (await sender.executeJavaScript('window.stats.writes')) < rounds * 200
          )
            await wait(10)
        }
      } else await wait(4000)
      output = await sender.executeJavaScript('window.stats')
      const elapsedMs = Math.round(performance.now() - clock)
      console.log(
        JSON.stringify({
          elapsedMs,
          received,
          sent,
          quiet,
          maxGapMs,
          maxForwardGapMs,
          jumps,
          output,
        }),
      )
    }
    source?.close()
    close()
    app.exit(
      output.samples > rounds * 192000 - 88000 &&
        !output.error &&
        !output.rejected &&
        (!uneven ||
          (received === rounds * 200 && output.writes === received && !quiet && !jumps)) &&
        output.drains === 0 &&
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
setTimeout(() => app.exit(2), rounds * (audioClock ? 16000 : 4000) + 20000)
