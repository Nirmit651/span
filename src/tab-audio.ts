import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { WebSocketServer, type WebSocket } from 'ws'
import type { WebContents } from 'electron'
import { MAX_WINDOWS } from './capacity.ts'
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

type OpenPanel = (url: string, fail: () => void) => void
type Route = {
  label: string
  packet: (data: Buffer) => void
  ended: (failed: boolean) => void
  show?: (tag: string) => void
  minimize?: (tag: string) => void
  timeout: NodeJS.Timeout
  streaming: boolean
  since: number
  count: number
}

// A picker must run in the browser that owns the source tab. Reuse that
// browser's authenticated page, even for requests made before it has loaded.
const panels = new Map<string | OpenPanel, ReturnType<typeof createPanel>>()
export function tabBridge(
  directory: string,
  open: OpenPanel,
  packet: Route['packet'],
  ended: Route['ended'],
  show?: Route['show'],
  label = 'Shared window',
  key: string | OpenPanel = open,
  minimize?: Route['minimize'],
) {
  let panel = panels.get(key)
  if (!panel) {
    panel = createPanel(directory, open, () => panels.delete(key))
    panels.set(key, panel)
  }
  return panel(label, packet, ended, show, minimize)
}

function createPanel(directory: string, open: OpenPanel, dispose: () => void) {
  const routes = new Map<number, Route>()
  // Never recycle a route number while the page can still send old packets.
  let next = 0
  const secret = randomBytes(32).toString('hex')
  // A public placement tag must never reveal the browser's connection secret.
  const tag = randomBytes(8).toString('hex')
  let host = ''
  let active = true
  let socket: WebSocket | undefined
  const ws = new WebSocketServer({ noServer: true, maxPayload: 3844, perMessageDeflate: false })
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
          .end(page ? bytes.toString().replace('</title>', ' ' + tag + '</title>') : bytes)
      } catch {
        res.writeHead(500).end()
        finish(true)
      }
    },
  )
  server.maxConnections = 8
  function finish(failed?: boolean) {
    if (!active) return
    active = false
    dispose()
    socket?.close()
    if (socket) setTimeout(() => socket?.terminate(), 1000).unref()
    server.close()
    server.closeAllConnections()
    ws.close()
    for (const [id] of routes) remove(id, failed)
  }
  function minimizeIfReady() {
    const current = [...routes.values()]
    if (current.length && current.every((r) => r.streaming)) current[0].minimize?.(tag)
  }
  function remove(id: number, failed?: boolean) {
    const route = routes.get(id)
    if (!route) return
    routes.delete(id)
    clearTimeout(route.timeout)
    if (active && socket && socket.readyState === socket.OPEN)
      socket.send(JSON.stringify({ remove: id }))
    if (!routes.size) finish()
    else if (active && !route.streaming) minimizeIfReady()
    if (failed !== undefined) route.ended(failed)
  }
  function announce(id: number, route: Route) {
    if (!socket || socket.readyState !== socket.OPEN) return
    socket.send(JSON.stringify({ id, label: route.label }))
    if (process.platform === 'win32') return route.show?.(tag)
    setTimeout(() => {
      if (routes.has(id) && !route.streaming) route.show?.(tag)
    }, 250).unref()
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
      client.on('error', () => finish(true))
      client.on('close', () => finish(false))
      for (const [id, route] of routes) announce(id, route)
      client.on('message', (data, binary) => {
        if (!active) return
        if (!binary || !Buffer.isBuffer(data) || (data.length !== 4 && data.length !== 3844))
          return finish(true)
        const id = data.readUInt32BE()
        if (!id || id > next) return finish(true)
        const route = routes.get(id)
        if (!route) return
        if (data.length === 4) return remove(id, false)
        const now = performance.now()
        if (now - route.since > 1000) {
          route.since = now
          route.count = 0
        }
        if (++route.count > 75) return remove(id, true)
        // Even a silent tab supplies PCM. Expire stalled routes separately.
        if (!route.streaming) {
          route.streaming = true
          minimizeIfReady()
          clearTimeout(route.timeout)
          route.timeout = setTimeout(() => remove(id, true), 6000)
        } else route.timeout.refresh()
        route.packet(data.subarray(4))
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
  return (
    label: string,
    packet: Route['packet'],
    ended: Route['ended'],
    show?: Route['show'],
    minimize?: Route['minimize'],
  ) => {
    if (routes.size >= MAX_WINDOWS) throw Error('Tab sound limit reached')
    const id = ++next
    const route = {
      packet,
      ended,
      show,
      minimize,
      label: label.slice(0, 180),
      timeout: setTimeout(() => remove(id, true), 300000),
      streaming: false,
      since: 0,
      count: 0,
    }
    routes.set(id, route)
    announce(id, route)
    return () => remove(id)
  }
}

export function panelArgs(url: string) {
  return ['--app=' + url, '--window-size=480,520']
}

export function tabAudio(
  wc: WebContents,
  browser: string,
  label: string,
  version: number,
  ready: () => void,
  ended: (failed: boolean) => void,
  showChooser?: (tag: string) => void,
  minimize?: Route['minimize'],
) {
  const packets = new AudioPackets('tab')
  let started = false
  const close = tabBridge(
    __dirname,
    (url, fail) => {
      // A separate window keeps the chooser out of the shared video window.
      const child = spawn(browser, panelArgs(url), { stdio: 'ignore', detached: true })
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
    label,
    browser,
    minimize,
  )
  return { close, ack: () => packets.ack() }
}
