// Exercise the real local page, direct audio, worklet, socket and cleanup. The picker result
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
        await until(() => js("document.querySelector('button')?.disabled === false"))
        await js(`(async()=>{
          window.close=()=>{window.panelClosed=true}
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
        await until(() =>
          js('stoppedTracks().every(Boolean) && (history.length>1 || window.panelClosed)'),
        )
        if (kind !== 'browser' || !suppressed) assert.equal(frames, 0)
      } finally {
        close()
      }
    }
    let address = ''
    const open = (value: string) => {
      assert.equal(address, '')
      address = value
    }
    const frames = [0, 0, 0, 0, 0]
    const ended: number[] = []
    const stops = frames.map((_, i) =>
      tabBridge(
        __dirname,
        open,
        (bytes) => {
          if (bytes.some(Boolean)) frames[i]++
        },
        () => ended.push(i),
        undefined,
        'Test <b>' + i,
      ),
    )
    try {
      await until(() => !!address)
      await window.loadURL(address)
      await until(() => js("document.querySelectorAll('article').length===5"))
      assert.equal(await js("document.querySelector('strong').textContent"), 'Test <b>0')
      await js(`(async()=>{
        const ctx = new AudioContext({sampleRate:48000,sinkId:{type:'none'}})
        await ctx.resume()
        const tracks = []
        window.isLive=()=>tracks.map(t=>t.readyState==='live')
        navigator.mediaDevices.getDisplayMedia=async()=>{
          const dst=ctx.createMediaStreamDestination()
          const tone=ctx.createOscillator()
          tone.connect(dst)
          tone.start()
          const audio=dst.stream.getAudioTracks()[0]
          const video=document.createElement('canvas').captureStream(1).getVideoTracks()[0]
          audio.getSettings=()=>({suppressLocalAudioPlayback:true,sampleRate:48000})
          video.getSettings=()=>({displaySurface:'browser'})
          tracks.push(audio)
          return new MediaStream([audio,video])
        }
        for (const row of document.querySelectorAll('article')) row.querySelector('button').click()
      })()`)
      await until(() => frames.every((n) => n >= 3))
      stops[2]()
      await until(() => js("!isLive()[2] && document.querySelectorAll('article').length === 4"))
      await js("document.querySelector('article button').click()")
      await until(() => ended.length === 1)
      assert.deepEqual(ended, [0])
      const before = frames.slice()
      await until(() => [1, 3, 4].every((i) => frames[i] > before[i] + 3))
      assert.deepEqual(await js('isLive()'), [false, true, false, true, true])
      await window.loadURL('about:blank')
      await until(() => ended.length === 4)
      assert.deepEqual(ended.sort(), [0, 1, 3, 4])
      console.log(
        'Verified five simultaneous tab audio routes, per-row return and shared panel cleanup',
      )
    } finally {
      for (const stop of stops) stop()
    }
    console.log(
      'Verified tab-only guard, suppression check, stereo transport and return on disconnect',
    )
  } finally {
    window.destroy()
  }
}
