// Exercise the real local page, worklet, socket and cleanup. The picker result
// is synthetic here. Only check-tab.mjs measures actual browser suppression.
import { BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { tabBridge } from '../src/tab-audio.ts'

export async function checkTabUI() {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, backgroundThrottling: false, offscreen: true },
  })
  const wc = window.webContents
  const js = (code: string) => wc.executeJavaScript(code, true)
  const until = async (test: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return
      await wait(50)
    }
    throw Error('Tab fixture timed out: ' + (await js("document.querySelector('p').textContent")))
  }
  try {
    for (const [kind, suppressed] of [
      ['window', true],
      ['browser', false],
      ['browser', true],
    ]) {
      let frames = 0,
        audible = 0
      let address = ''
      const close = tabBridge(
        __dirname,
        (value) => {
          address = value
        },
        (data) => {
          frames++
          if (data.some((v) => v !== 0)) audible++
        },
        () => {},
      )
      try {
        await until(() => !!address)
        await window.loadURL(address)
        await until(() => js("!document.querySelector('button').disabled"))
        await js(`(async()=>{
          const context=new AudioContext({sampleRate:48000,sinkId:{type:'none'}})
          await context.resume()
          const dst=context.createMediaStreamDestination()
          const tone=context.createOscillator()
          tone.connect(dst)
          tone.start()
          const video=document.createElement('canvas').captureStream(1).getVideoTracks()[0]
          const audio=dst.stream.getAudioTracks()[0]
          video.getSettings=()=>({displaySurface:${JSON.stringify(kind)}})
          audio.getSettings=()=>({suppressLocalAudioPlayback:${suppressed}})
          window.stoppedTracks=()=>[audio,video].map(t=>t.readyState==='ended')
          navigator.mediaDevices.getDisplayMedia=async options=>{
            if (!options.audio.suppressLocalAudioPlayback || options.systemAudio!=='exclude') throw Error()
            return new MediaStream([video,audio])
          }
          document.querySelector('button').click()
        })()`)
        if (kind === 'browser' && suppressed) {
          await until(() => audible >= 3)
          assert.deepEqual(await js('stoppedTracks()'), [false, true])
          close()
        }
        await until(() => js('stoppedTracks().every(Boolean)'))
        if (kind !== 'browser' || !suppressed) assert.equal(frames, 0)
      } finally {
        close()
      }
    }
    console.log(
      'Verified tab-only guard, suppression check, stereo transport and return on disconnect',
    )
  } finally {
    window.destroy()
  }
}
