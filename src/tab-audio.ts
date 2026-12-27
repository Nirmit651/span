import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { WebSocketServer, type WebSocket } from 'ws'
import type { WebContents } from 'electron'
import { AudioPackets } from './audio.ts'

// The native window owner can only select a known browser, never a command or path.
export function browserPath(name: string) {
  const browser = new Map([
    ['chrome', ['Google Chrome', 'Google/Chrome/Application/chrome.exe']],
    ['edge', ['Microsoft Edge', 'Microsoft/Edge/Application/msedge.exe']],
    ['brave', ['Brave Browser', 'BraveSoftware/Brave-Browser/Application/brave.exe']],
  ]).get(name)
  if (!browser) return
  const [app, exe] = browser
  const paths =
    process.platform === 'darwin'
      ? [join('/Applications', app + '.app', 'Contents/MacOS', app)]
      : [
          process.env.ProgramFiles,
          process.env['ProgramFiles(x86)'],
          process.env.LOCALAPPDATA,
        ].flatMap((root) => (root ? [join(root, exe)] : []))
  return paths.find((path) => existsSync(path))
}

// One local browser page per approved share. The fragment is never sent in HTTP
// requests and is erased from the address bar before the picker becomes usable.
export function tabBridge(
  directory: string,
  open: (url: string, fail: () => void) => void,
  packet: (data: Buffer) => void,
  ended: (failed: boolean) => void,
  showChooser?: (tag: string) => void,
) {
  const secret = randomBytes(32).toString('hex')
  // A public placement tag must never reveal the browser's connection secret.
  const tag = randomBytes(8).toString('hex')
  let host = ''
  let active = true
  let streaming = false
  let socket: WebSocket | undefined
  const ws = new WebSocketServer({ noServer: true, maxPayload: 3840, perMessageDeflate: false })
  const server = createServer(
    { maxHeaderSize: 4096, headersTimeout: 5000, requestTimeout: 5000 },
    (req, res) => {
      const page = req.url === '/'
      if (
        !active ||
        req.headers.host !== host ||
        req.method !== 'GET' ||
        (!page && req.url !== '/tab.js' && req.url !== '/stereo.js')
      ) {
        res.writeHead(404).end()
        return
      }
      try {
        const bytes = readFileSync(
          join(directory, page ? 'tab.html' : req.url === '/tab.js' ? 'tab.js' : 'stereo.js'),
        )
        res
          .writeHead(200, {
            'Content-Type': page ? 'text/html; charset=utf-8' : 'text/javascript',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Permissions-Policy': 'microphone=(), camera=(), display-capture=(self)',
            'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src ws://${host}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
          })
          .end(
            page && showChooser
              ? bytes.toString().replace('</title>', ' ' + tag + '</title>')
              : bytes,
          )
      } catch {
        res.writeHead(500).end()
        finish(true)
      }
    },
  )
  server.maxConnections = 8
  let timeout = setTimeout(() => finish(true), 300000)
  function finish(failed?: boolean) {
    if (!active) return
    active = false
    clearTimeout(timeout)
    socket?.close()
    if (socket) setTimeout(() => socket?.terminate(), 1000).unref()
    server.close()
    server.closeAllConnections()
    ws.close()
    if (failed !== undefined) ended(failed)
  }
  server.on('error', () => finish(true))
  server.on('upgrade', (req, stream, head) => {
    if (
      !active ||
      socket ||
      req.method !== 'GET' ||
      req.url !== '/audio' ||
      req.headers.host !== host ||
      req.headers.origin !== 'http://' + host ||
      req.headers['sec-websocket-protocol'] !== secret
    ) {
      stream.destroy()
      return
    }
    ws.handleUpgrade(req, stream, head, (client) => {
      socket = client
      if (showChooser)
        setTimeout(() => {
          if (active && !streaming && client.readyState === client.OPEN) showChooser(tag)
        }, 250).unref()
      client.on('error', () => finish(true))
      client.on('close', () => finish(false))
      let since = 0,
        count = 0
      client.on('message', (data, binary) => {
        if (!active) return
        if (!binary && data.toString() === 'stop') return finish(false)
        if (!binary || !Buffer.isBuffer(data) || data.length !== 3840) return finish(true)
        streaming = true
        const now = performance.now()
        if (now - since > 1000) {
          since = now
          count = 0
        }
        if (++count > 75) return finish(true)
        // Even a silent tab supplies PCM. Return audio if the worklet stalls.
        clearTimeout(timeout)
        timeout = setTimeout(() => finish(true), 6000)
        packet(data)
      })
    })
  })
  server.on('listening', () => {
    if (!active) return server.close()
    const addr = server.address()
    if (!addr || typeof addr === 'string') return finish(true)
    host = '127.0.0.1:' + addr.port
    open('http://' + host + '/#' + secret, () => finish(true))
  })
  server.listen(0, '127.0.0.1')
  return () => finish()
}

export function tabAudio(
  wc: WebContents,
  browser: string,
  version: number,
  ready: () => void,
  ended: (failed: boolean) => void,
  showChooser?: (tag: string) => void,
) {
  const packets = new AudioPackets()
  let started = false
  const close = tabBridge(
    __dirname,
    (url, fail) => {
      // A separate window keeps the chooser out of the shared video window.
      const child = spawn(browser, ['--new-window', url], { stdio: 'ignore', detached: true })
      child.on('error', fail)
      child.unref()
    },
    (data) => {
      if (!started) {
        started = true
        ready()
      }
      if (!wc.isDestroyed())
        packets.push(data, (bytes) =>
          wc.send('update', 'pcm', { version, queuedAt: Date.now(), bytes: new Uint8Array(bytes) }),
        )
    },
    ended,
    showChooser,
  )
  return { close, ack: () => packets.ack() }
}
