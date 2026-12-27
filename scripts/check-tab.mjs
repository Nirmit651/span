// Real browser picker, isolated profile and two disposable tones. No LAN peers.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { browserPath, tabBridge } from '../src/tab-audio.ts'
const browser = browserPath(process.argv[2] ?? 'chrome')
if (!browser) throw Error('Choose an installed browser: chrome, brave or edge')
const dir = mkdtempSync(join(tmpdir(), 'span-tab-'))
const tabs = [500, 850].map((hz) => {
  const file = join(dir, hz + '.html')
  writeFileSync(
    file,
    `<!doctype html><title>Span ${hz}</title><style>body{font:24px system-ui;padding:10vh;background:#eef9f6}button{font:inherit;color:white;background:#007666;padding:15px 24px;border:0;border-radius:10px}</style>
  <h1>Span ${hz}</h1><button>Play ${hz} Hz</button>
  <p>${hz === 500 ? 'Next, play the tone in Span 850.' : 'Next, open Span · Tab sound and choose Span 500 with tab audio on.'}</p>
  <script>
  const b=document.querySelector('button')
  b.onclick=async()=>{
    b.disabled=true
    const c=new AudioContext()
    await c.resume()
    const tone=c.createOscillator(),g=c.createGain()
    g.gain.value=0.012
    tone.frequency.value=${hz}
    tone.connect(g).connect(c.destination)
    tone.start()
    tone.stop(c.currentTime+90)
    b.textContent='Playing ${hz} Hz'
    tone.onended=()=>{c.close();b.disabled=false;b.textContent='Play again'}
  }</script>`,
  )
  return pathToFileURL(file).href
})
function strength(data, hz) {
  let x = 0,
    y = 0
  for (let i = 0; i < 960; i++) {
    const value = data.readInt16LE(i * 4)
    const phase = (2 * Math.PI * i * hz) / 48000
    x += value * Math.sin(phase)
    y += value * Math.cos(phase)
  }
  return Math.hypot(x, y) / 480
}
let child,
  done = false,
  count = 0,
  selected = 0,
  other = 0
const stop = tabBridge(
  resolve('dist'),
  (url, fail) => {
    child = spawn(
      browser,
      [
        '--user-data-dir=' + dir,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=810,560',
        ...tabs,
        url,
      ],
      { stdio: 'ignore' },
    )
    child.once('error', fail)
    child.once('exit', () => {
      if (!done) finish('Browser closed')
    })
    console.log('Play both tones, then choose Span 500 with tab audio in the third tab.')
  },
  (data) => {
    count++
    if (strength(data, 500) > 50) selected++
    if (strength(data, 850) > 50) other++
    if (count === 210) finish(selected >= 165 && !other ? '' : 'Unexpected frequency mix')
  },
  (failed) => finish(failed ? 'Failed to connect' : 'Selection cancelled or ended'),
)
function finish(error) {
  if (done) return
  done = true
  stop()
  console.log({ packets: count, selected, other })
  if (error) {
    console.error(error)
    process.exitCode = 1
  } else
    console.log(
      'Selected tab received. Second frequency absent. Check that both tones return locally.',
    )
  setTimeout(() => {
    child?.kill()
    setTimeout(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }), 1600)
  }, 3500)
}
process.on('SIGINT', () => finish('Interrupted'))
setTimeout(() => finish('Timed out'), 305000).unref()
