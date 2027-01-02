import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { nativePath } from './native-path.ts'
import { TAB_PACKET_LIMIT } from './playout.ts'
import type { WebContents } from 'electron'

export type AudioMode = 'local' | 'application' | 'move' | 'system'
export function audioMode(value: unknown): AudioMode {
  return value === 'application' || value === 'move' || value === 'system' ? value : 'local'
}

export class AudioPackets {
  private pending = Buffer.alloc(0)
  private outstanding = 0
  private readonly limit: number
  constructor(source: 'app' | 'tab' = 'app') {
    this.limit = source === 'tab' ? TAB_PACKET_LIMIT : 6
  }
  push(data: Buffer, send: (bytes: Buffer) => void) {
    const bytes = 3840
    const block = Buffer.concat([this.pending, data])
    const count = Math.floor(block.length / bytes)
    this.pending = block.subarray(count * bytes)
    for (let i = Math.max(0, count - (this.limit - this.outstanding)); i < count; i++) {
      this.outstanding++
      send(block.subarray(i * bytes, (i + 1) * bytes))
    }
  }
  ack() {
    if (this.outstanding) this.outstanding--
  }
}

// Only the locally selected window ID can reach the capture process. There
// is no "try system audio instead" path on capture failure.
export function appAudio(wc: WebContents, windowId: number, version: number, move = false) {
  const child = spawn(nativePath(process.platform === 'darwin' ? 'input' : 'input.exe'), [
    move ? '--move-audio' : '--app-audio',
    String(windowId),
  ])
  // Moved sound can catch up on the receiver's audio clock after a renderer stall.
  const packets = new AudioPackets(move ? 'tab' : 'app')
  let active = true
  function close() {
    if (!active) return
    active = false
    clearTimeout(timeout)
    child.stdin.end()
    // EOF lets the routing helper return the app to its original output.
    if (move) {
      const timer = setTimeout(() => child.kill(), 3000)
      timer.unref()
      child.once('exit', () => clearTimeout(timer))
    } else child.kill()
  }
  function fail() {
    if (!active) return
    close()
    if (!wc.isDestroyed()) wc.send('update', 'audioFailed', version)
  }
  const timeout = setTimeout(fail, 6000)
  child.on('error', fail)
  child.on('exit', fail)
  child.stdin.on('error', () => {})
  child.stdout.on('error', fail)
  // Pipe chunks can split the native readiness line, including Windows CRLF.
  const status = createInterface({ input: child.stderr, crlfDelay: Infinity })
  status.on('error', fail)
  status.on('line', (line) => {
    if (line === 'ready') clearTimeout(timeout)
  })
  child.stdout.on('data', (chunk) => {
    // Separate stdout and stderr pipes can deliver PCM before the ready signal.
    if (active && !wc.isDestroyed())
      packets.push(chunk, (b) =>
        wc.send('update', 'pcm', { version, queuedAt: Date.now(), bytes: new Uint8Array(b) }),
      )
  })
  return { close, ack: () => packets.ack() }
}
