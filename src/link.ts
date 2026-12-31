import tls from 'node:tls'
import { duplexPair } from 'node:stream'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import dgram from 'node:dgram'
import { X509Certificate } from 'node:crypto'
import { generate } from 'selfsigned'
import { hardwareLimit, validLimit } from './capacity.ts'
// The multi-window loopback build must not contend with a live desktop share.
declare const SPAN_LOOPBACK_PORT: number
export const PORT = typeof SPAN_LOOPBACK_PORT === 'number' ? SPAN_LOOPBACK_PORT : 47621
export const MAX = 6 * 1024 * 1024
export type Identity = { cert: string; key: string }
export type Peer = {
  ip: string
  id: string
  mac: boolean
  build?: string
  limit?: number
  duplex?: boolean
}
export type Packet = { build?: string; op: string; data?: any; limit?: number; duplex?: boolean }
export async function identity(): Promise<Identity> {
  const pem = await generate([{ name: 'commonName', value: 'Span' }], {
    algorithm: 'sha256',
    keySize: 2048,
    notAfterDate: new Date(Date.now() + 5 * 365 * 86400000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true },
      { name: 'extKeyUsage', clientAuth: true, serverAuth: true },
    ],
  })
  return { cert: pem.cert, key: pem.private }
}
function v4(ip: string) {
  return ip.split('.').reduce((a, b) => (a << 8) | Number(b), 0)
}
export function interfaces() {
  return Object.values(networkInterfaces())
    .flat()
    .filter(
      (n) =>
        n &&
        !n.internal &&
        n.family === 'IPv4' &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(n.address),
    )
    .map((n) => {
      const mask = v4(n!.netmask),
        network = v4(n!.address) & mask
      const broadcast = [24, 16, 8, 0].map((o) => ((network | ~mask) >>> o) & 255).join('.')
      return {
        ip: n!.address,
        broadcast,
        has: (ip: string) => isIPv4(ip) && (v4(ip) & mask) === network,
      }
    })
}
export function parseBeacon(bytes: Buffer, ip: string): Peer | undefined {
  if (bytes.length > 150 || !isIPv4(ip)) return
  const m = /^SPAN1 (mac|win) ((?:[A-F0-9]{2}:){31}[A-F0-9]{2})$/.exec(bytes.toString())
  if (m) return { ip, id: m[2], mac: m[1] === 'mac' }
}
export function shouldDial(local: Pick<Peer, 'mac' | 'id'>, peer: Peer) {
  // Some Windows networks replace outbound TLS certificates. Keep both pins intact.
  return local.mac !== peer.mac ? local.mac : local.id < peer.id
}
export function invite(sender: string, target: string) {
  return 'SPAN1-ASK ' + sender + ' ' + target
}
export function invitedPeer(bytes: Buffer, ip: string, target: string, peers: Map<string, Peer>) {
  if (bytes.length !== invite(target, target).length) return
  const peer = peers.get(bytes.toString().split(' ')[1])
  if (peer?.ip === ip && bytes.toString() === invite(peer.id, target)) return peer
}
export class Frames {
  pending = ''
  receive(chunk: Buffer, limit: number | (() => number), deliver: (p: Packet) => void) {
    // A confirmation and the first authenticated frame can arrive together.
    const max = typeof limit === 'number' ? () => limit : limit
    // JSON on the wire is UTF-8. Keep incomplete characters until a whole line is available.
    this.pending += chunk.toString('latin1')
    let n
    while ((n = this.pending.indexOf('\n')) !== -1) {
      if (n > max()) throw Error('Frame too large')
      const packet = JSON.parse(Buffer.from(this.pending.slice(0, n), 'latin1').toString())
      this.pending = this.pending.slice(n + 1)
      if (!packet || typeof packet.op !== 'string' || packet.op.length > 24)
        throw Error('Invalid frame')
      deliver(packet)
    }
    if (this.pending.length > max()) throw Error('Partial frame too large')
  }
}
declare const SPAN_BUILD: string
export class Link {
  readonly build = typeof SPAN_BUILD === 'string' ? SPAN_BUILD : 'dev'
  id: string
  mac = process.platform === 'darwin'
  trusted = ''
  enabled = true
  pausedByLock = false
  peers = new Map<string, Peer & { seen: number }>()
  peer?: Peer
  code = ''
  accepted = false
  online = false
  private credentials: Identity
  private otherAccepted = false
  private sock?: tls.TLSSocket
  private server?: tls.Server
  private udp?: dgram.Socket
  private timer?: NodeJS.Timeout
  private dialing?: tls.TLSSocket
  private requested?: Peer
  private fallback?: NodeJS.Timeout
  private retry?: NodeJS.Timeout
  private lastDial?: { peer: Peer; port: number }
  readonly capacity: number = hardwareLimit()
  get windowLimit() {
    return Math.min(this.capacity, this.peer?.limit ?? 2)
  }
  private nextInvite = 0
  private receivedAt = 0
  private pairingUntil = 0
  private localOnly: boolean
  private port = PORT
  onState = () => {}
  onData = (p: Packet) => {}
  onError = (s: string) => {}
  onTrust = (id: string) => {}
  constructor(credentials: Identity, localOnly = false, loopbackLimit?: number) {
    if (localOnly && validLimit(loopbackLimit)) this.capacity = loopbackLimit
    this.credentials = credentials
    this.id = new X509Certificate(credentials.cert).fingerprint256
    this.localOnly = localOnly
  }
  private local(ip: string) {
    return this.localOnly ? ip === '127.0.0.1' : interfaces().some((n) => n.has(ip))
  }
  async start() {
    const server = (this.server = tls.createServer(
      {
        ...this.credentials,
        minVersion: 'TLSv1.3',
        requestCert: true,
        rejectUnauthorized: false,
        handshakeTimeout: 4000,
      },
      (s) => this.attach(s),
    ))
    server.maxConnections = 8
    server.on('tlsClientError', (e: NodeJS.ErrnoException) => {
      if (this.enabled && !this.sock)
        this.onError('Incoming TLS handshake failed (' + (e.code ?? 'unknown') + ').')
    })
    server.on('connection', (s) => {
      if (!this.enabled || !this.local(s.remoteAddress ?? '')) s.destroy()
    })
    server.on('error', () =>
      this.onError('Cannot listen on TCP 47621. Check for another copy of Span.'),
    )
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.localOnly ? 0 : PORT, this.localOnly ? '127.0.0.1' : '0.0.0.0', () =>
        resolve(),
      )
    })
    this.port = (server.address() as { port: number }).port
    if (!this.localOnly) {
      const udp = (this.udp = dgram.createSocket('udp4'))
      udp.on('error', () => this.onError('LAN discovery failed. Check Local Network access.'))
      udp.on('message', (bytes, r) => {
        if (!this.discovering || !this.local(r.address)) return
        if (bytes.length > 150 && r.port === PORT) {
          const p = invitedPeer(bytes, r.address, this.id, this.peers)
          if (p && shouldDial(this, p) && Date.now() >= this.nextInvite) {
            this.nextInvite = Date.now() + 3000
            this.connect(p)
          }
          return
        }
        const p = parseBeacon(bytes, r.address)
        if (!p || p.id === this.id || (!this.peers.has(p.id) && this.peers.size >= 24)) return
        this.peers.set(p.id, { ...p, seen: Date.now() })
        if (p.id === this.trusted && shouldDial(this, p)) this.connect(p)
        this.onState()
      })
      udp.bind(PORT, () => udp.setBroadcast(true))
    }
    this.heartbeat()
    return this.port
  }
  private heartbeat() {
    this.timer = setInterval(() => {
      if (!this.enabled) return
      const now = Date.now()
      for (const [id, p] of this.peers)
        if (now - p.seen > 8000) {
          this.peers.delete(id)
          this.onState()
        }
      if (this.sock && now - this.receivedAt > 5000) this.sock.destroy()
      else if (this.sock) this.write({ op: 'ping' })
      if (this.code && now > this.pairingUntil) this.disconnect()
      if (this.requested) this.sendInvite(this.requested)
      if (this.udp && this.discovering)
        for (const n of interfaces())
          this.udp.send(
            'SPAN1 ' + (this.mac ? 'mac' : 'win') + ' ' + this.id,
            PORT,
            n.broadcast,
            () => {},
          )
    }, 1500)
  }
  // Isolate same-process media checks from the host's TCP loopback policy.
  // Both endpoints still complete TLS and check each other's exact certificate.
  pairFixture(other: Link) {
    if (
      other === this ||
      [this, other].some(
        (p) => !p.localOnly || !p.enabled || p.server || p.timer || p.sock || p.dialing,
      )
    )
      throw Error('Expected two unused local test peers')
    const [a, b] = duplexPair()
    const server = new tls.TLSSocket(b, {
      ...other.credentials,
      isServer: true,
      minVersion: 'TLSv1.3',
      requestCert: true,
      rejectUnauthorized: false,
    })
    const client = tls.connect({
      ...this.credentials,
      socket: a,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: false,
    })
    for (const [local, remote, socket] of [
      [this, other, client],
      [other, this, server],
    ] as const) {
      local.heartbeat()
      local.dialing = socket
      socket.once('error', () => local.onError('Local TLS handshake failed.'))
      socket.once(local === this ? 'secureConnect' : 'secure', () => {
        if (local.dialing !== socket) return socket.destroy()
        local.dialing = undefined
        local.attach(socket, remote.id, 0)
      })
    }
  }
  get discovering() {
    return this.enabled && !this.sock
  }
  private sendInvite(p: Peer) {
    this.udp?.send(invite(this.id, p.id), PORT, p.ip, () => {})
  }
  pair(p: Peer) {
    if (
      !this.enabled ||
      this.sock ||
      this.dialing ||
      this.requested ||
      (this.trusted && this.trusted !== p.id) ||
      !this.local(p.ip)
    )
      return
    if (!this.udp || shouldDial(this, p)) return this.connect(p)
    // A unicast invitation only selects who opens TLS. Both users still confirm.
    this.requested = p
    this.sendInvite(p)
    this.fallback = setTimeout(() => {
      this.requested = undefined
      this.connect(p)
    }, 4500)
  }
  connect(p: Peer, port = PORT) {
    if (
      !this.enabled ||
      this.sock ||
      this.dialing ||
      !this.local(p.ip) ||
      p.id === this.id ||
      (this.trusted && this.trusted !== p.id)
    )
      return
    const s = (this.dialing = tls.connect(
      { ...this.credentials, host: p.ip, port, minVersion: 'TLSv1.3', rejectUnauthorized: false },
      () => {
        if (this.dialing !== s) return s.destroy()
        this.dialing = undefined
        this.attach(s, p.id, port)
      },
    ))
    let cause = 'timeout'
    s.setTimeout(4000, () => s.destroy())
    s.on('error', (e: NodeJS.ErrnoException) => {
      cause = e.code ?? 'TLS error'
    })
    s.on('close', () => {
      if (this.dialing === s) {
        this.dialing = undefined
        this.onError(
          'Could not reach device (' +
            cause +
            '). Check network access or try pairing from the other computer.',
        )
      }
    })
  }
  private attach(s: tls.TLSSocket, expected?: string, port = PORT) {
    s.on('error', () => {})
    // Self-signed peers prove possession during TLS. Verify their pin before accepting data.
    const certificate = s.getPeerCertificate()
    const id = certificate?.fingerprint256
    if (!this.enabled || this.sock || id === this.id) return s.destroy()
    if (
      !id ||
      (expected && id !== expected) ||
      (this.requested && id !== this.requested.id) ||
      (this.trusted && id !== this.trusted)
    ) {
      // Issuer names are untrusted. Use them only to explain a rejected pin.
      const issuer = certificate?.issuer?.CN
      if (!id) this.onError('TLS peer did not present a certificate.')
      else if (certificate.subject?.CN === 'Span' && issuer && issuer !== 'Span')
        this.onError(
          'Certificate mismatch. Connection refused. A different issuer signed the Span certificate. Check for TLS inspection on this network or computer.',
        )
      else
        this.onError(
          'Certificate mismatch. Connection refused. Verify the peer identity on both computers.',
        )
      return s.destroy()
    }
    clearTimeout(this.fallback)
    clearTimeout(this.retry)
    this.requested = undefined
    this.receivedAt = Date.now()
    this.sock = s
    this.peer = { id, ip: this.localOnly ? '127.0.0.1' : s.remoteAddress!, mac: false }
    s.setTimeout(6000)
    s.on('timeout', () => s.destroy())
    s.setNoDelay(true)
    s.on('close', () => {
      if (this.sock !== s) return
      const retry = this.online && !!expected
      this.disconnect()
      if (retry) this.recover()
    })
    this.accepted = this.trusted === id
    this.pairingUntil = Date.now() + 60000
    this.code = s
      .exportKeyingMaterial(6, 'EXPORTER-Span-Pair-v1', Buffer.alloc(0))
      .toString('hex')
      .toUpperCase()
      .match(/.{4}/g)!
      .join(' ')
    const frames = new Frames()
    const frameLimit = () => (this.online ? MAX : 512)
    let progress = 0
    let hello = false,
      rate = 0,
      stamp = Date.now(),
      volume = 0
    const receive = (bytes: Buffer) => {
      try {
        if (Date.now() - stamp >= 1000) {
          stamp = Date.now()
          rate = volume = 0
        }
        if ((volume += bytes.length) > 64 * 1024 * 1024) throw Error()
        frames.receive(bytes, frameLimit, (p) => {
          if (this.sock !== s || ++rate > 3000) throw Error()
          progress = 0
          this.receivedAt = Date.now()
          if (p.op === 'ping') return
          if (!hello) {
            if (p.op !== 'hello' || typeof p.data !== 'boolean') throw Error()
            this.peer!.mac = p.data
            this.peer!.duplex = p.duplex === true
            if (typeof p.build === 'string' && /^(dev|[a-f0-9]{7,12}(-dirty)?)$/.test(p.build))
              this.peer!.build = p.build
            hello = true
            this.onState()
            return
          }
          if (!this.online) {
            if (p.op !== 'confirm' || this.otherAccepted) throw Error()
            if (validLimit(p.limit)) this.peer!.limit = p.limit
            this.otherAccepted = true
            this.activate()
            return
          }
          this.onData(p)
        })
        // Heartbeats queue behind file data on the same stream. Require real
        // progress on a bounded, authenticated frame before renewing the timer.
        if (this.online && this.sock === s && frames.pending.length - progress >= 16 * 1024) {
          progress = frames.pending.length
          this.receivedAt = Date.now()
        }
      } catch {
        s.destroy()
      }
    }
    // Only pairFixture uses port zero. duplexPair can otherwise deliver a
    // request inside write() and reenter TLS while a large reply is pending.
    s.on('data', port ? receive : (bytes: Buffer) => queueMicrotask(() => receive(bytes)))
    this.write({ op: 'hello', data: this.mac, build: this.build, duplex: true })
    if (expected && port) this.lastDial = { peer: this.peer, port }
    else this.lastDial = undefined
    if (this.accepted) this.write({ op: 'confirm', limit: this.capacity })
  }
  confirm(code: string) {
    if (
      !this.sock ||
      !this.code ||
      this.code !== code ||
      this.accepted ||
      Date.now() > this.pairingUntil
    )
      return
    this.accepted = true
    this.write({ op: 'confirm', limit: this.capacity })
    this.activate()
  }
  private activate() {
    if (this.accepted && this.otherAccepted) {
      this.trusted = this.peer!.id
      this.onTrust(this.trusted)
      this.code = ''
      this.online = true
    }
    this.onState()
  }
  private write(p: Packet) {
    const frame = JSON.stringify(p) + '\n'
    if (!this.sock || Buffer.byteLength(frame) > MAX || this.sock.writableLength > MAX * 2) {
      this.disconnect()
      return false
    }
    this.sock.write(frame)
    return true
  }
  send(op: string, data?: unknown) {
    return this.online && this.write({ op, data })
  }
  // Retry only the last pinned outbound endpoint. LAN beacons still handle
  // DHCP changes, inbound peers and longer outages. Never restore grants.
  recover() {
    clearTimeout(this.retry)
    const last = this.lastDial
    if (!last || !this.enabled || this.sock || last.peer.id !== this.trusted) return
    const delays = [800, 2500, 6000, 12000]
    const attempt = () => {
      if (!this.enabled || this.sock || this.lastDial !== last || last.peer.id !== this.trusted)
        return
      this.connect(last.peer, last.port)
      if (delays.length) this.retry = setTimeout(attempt, delays.shift())
    }
    this.retry = setTimeout(attempt, delays.shift())
  }
  lock() {
    if (!this.enabled) return
    this.pausedByLock = true
    this.enabled = false
    this.peers.clear()
    this.disconnect()
  }
  unlock() {
    if (!this.pausedByLock) return
    this.pausedByLock = false
    if (this.trusted) {
      this.enabled = true
      this.recover()
    }
    this.onState()
  }
  disconnect() {
    clearTimeout(this.retry)
    clearTimeout(this.fallback)
    this.requested = undefined
    this.sock?.destroy()
    this.dialing?.destroy()
    this.dialing = this.sock = undefined
    this.peer = undefined
    this.code = ''
    this.online = this.accepted = this.otherAccepted = false
    this.onState()
  }
  close() {
    clearInterval(this.timer)
    this.pausedByLock = false
    this.enabled = false
    this.disconnect()
    this.udp?.close()
    this.server?.close()
  }
}
