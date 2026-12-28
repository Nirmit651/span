import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import type { WebContents } from 'electron'

export type AudioMode = 'local' | 'application' | 'system'
export function audioMode(value: unknown): AudioMode {
  return value === 'application' || value === 'system' ? value : 'local'
}

// PCM16 stereo. A 60 ms stall can deliver three delayed packets plus the current one.
// A stalled renderer must not build up seconds of audio behind the picture.
const inFlight = 4
export class AudioPackets {
  private pending = Buffer.alloc(0)
  private outstanding = 0
  push(data: Buffer, send: (bytes: Buffer) => void) {
    const bytes = 3840
    const block = Buffer.concat([this.pending, data])
    const count = Math.floor(block.length / bytes)
    this.pending = block.subarray(count * bytes)
    for (let i = Math.max(0, count - (inFlight - this.outstanding)); i < count; i++) {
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
export function appAudio(wc: WebContents, windowId: number, version: number) {
  const child = spawn(join(__dirname, process.platform === 'darwin' ? 'input' : 'input.exe'), [
    '--app-audio',
    String(windowId),
  ])
  const packets = new AudioPackets()
  let active = true
  function close() {
    if (!active) return
    active = false
    clearTimeout(timeout)
    child.stdin.end()
    child.kill()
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
