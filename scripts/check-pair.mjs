// Run on two hosts with Span closed. Only test messages are accepted.
import { Link, identity, shouldDial } from '../src/link.ts'
import { createInterface } from 'node:readline'
import { performance } from 'node:perf_hooks'
import { randomBytes, createHash } from 'node:crypto'
import { Transfer } from '../src/files.ts'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const rl = createInterface({ input: process.stdin, output: process.stdout })
const link = new Link(await identity())
const motion = process.argv.includes('--motion')
const sent = [],
  arrivals = []
const phases = ['baseline', 'echo', 'paced', 'echo', 'baseline']
const length = 400
const samples = phases.length * length
let probeTimer
const root = mkdtempSync(join(tmpdir(), 'span-check-'))
const path = join(root, 'pattern.bin')
writeFileSync(path, randomBytes(512 * 1024))
const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const files = new Transfer((op, data) => link.send(op, data))
const cleanup = () => {
  clearInterval(probeTimer)
  files.cancel(false)
  link.close()
  rl.close()
  rmSync(root, { recursive: true, force: true })
}
const alarm = setTimeout(() => {
  console.error('Timed out')
  process.exitCode = 1
  cleanup()
}, 120000)
const finish = () => {
  clearTimeout(alarm)
  cleanup()
}
process.once('SIGINT', finish)
let offered = false,
  asked = '',
  reconnecting = false,
  connected = false,
  round = 0,
  stamp = 0,
  expected = '',
  receiver = false
const rtts = []
function ping() {
  stamp = performance.now()
  link.send('check', round)
}
link.onState = () => {
  if (!link.enabled) return
  if (link.online && !connected) {
    connected = true
    if (motion) {
      console.log('Connected. Measuring synthetic Mac to Windows packet spacing.')
      if (link.mac) {
        probeTimer = setInterval(() => {
          const i = sent.length
          sent.push(performance.now())
          link.send('motion-probe', { i, x: (i % 100) / 100, y: 0.5, type: 'move', button: 0 })
          if (sent.length === samples) clearInterval(probeTimer)
        }, 8)
      }
      return
    }
    receiver = link.id > link.peer.id
    if (process.argv.includes('--reconnect') && !reconnecting) {
      reconnecting = true
      console.log('Connected. Waiting for a deliberate test disconnect and trusted reconnect.')
      if (!receiver) setTimeout(() => link.disconnect(), 500)
      return
    }
    if (reconnecting) console.log('Automatically reconnected with the same pin')
    console.log('Connected. Measuring round trips and both file directions.')
    if (!receiver) ping()
  } else if (!link.online && connected && reconnecting) {
    connected = false
  } else if (link.code && !link.accepted && asked !== link.code) {
    asked = link.code
    const code = asked
    rl.question('Compare ' + code + ' on both computers. Type yes only if identical. ', (s) => {
      if (s === 'yes') link.confirm(code)
      else finish()
    })
  } else if (!link.peer && !offered && link.peers.size === 1) {
    const [peer] = link.peers.values()
    if (!shouldDial(link, peer)) {
      offered = true
      link.pair(peer)
    }
  }
}
function offer() {
  link.send('digest', digest(path))
  files.offer([path])
}
files.update = () => {
  if (
    files.mode === 'offer' &&
    files.list.length === 1 &&
    files.list[0].name === 'pattern.bin' &&
    files.total === 524288
  )
    files.accept()
  if (files.mode === 'ready') {
    if (digest(files.paths[0]) !== expected) throw Error('File mismatch')
    console.log('Received 512 KiB with matching digest')
    files.cancel(false)
    if (receiver) offer()
    else link.send('done')
  }
}
files.error = () => {
  process.exitCode = 1
  finish()
}
link.onData = ({ op, data }) => {
  if (motion) {
    if (
      !link.mac &&
      op === 'motion-probe' &&
      arrivals.length < samples &&
      data?.i === arrivals.length
    ) {
      arrivals.push(performance.now())
      const phase = phases[Math.floor(data.i / length)]
      if (phase === 'echo') link.send('ping')
      if (data.i % length === 0) {
        clearInterval(probeTimer)
        if (phase === 'paced') probeTimer = setInterval(() => link.send('ping'), 12)
      }
      if (arrivals.length === samples)
        link.send(
          'motion-result',
          arrivals.map((t) => t - arrivals[0]),
        )
    }
    if (
      link.mac &&
      op === 'motion-result' &&
      sent.length === samples &&
      Array.isArray(data) &&
      data.length === samples &&
      data.every((n, i) => Number.isFinite(n) && n >= 0 && n <= 120000 && (!i || n >= data[i - 1]))
    ) {
      for (const [i, name] of phases.entries()) {
        const times = data.slice(i * length, (i + 1) * length)
        const gaps = times
          .slice(1)
          .map((t, i) => t - times[i])
          .sort((a, b) => a - b)
        console.log(
          name,
          'gap ms p50/p95/p99/max',
          [0.5, 0.95, 0.99, 1].map((q) => gaps[Math.floor((gaps.length - 1) * q)].toFixed(1)),
          'under 1ms',
          gaps.filter((n) => n < 1).length,
          'over 20ms',
          gaps.filter((n) => n > 20).length,
        )
      }
      writeFileSync(
        'dist/check-motion.json',
        JSON.stringify({ sent: sent.map((t) => t - sent[0]), received: data }),
      )
      link.send('motion-done')
      setTimeout(finish, 500)
    }
    if (!link.mac && op === 'motion-done') {
      console.log('Measured', arrivals.length, 'synthetic packets')
      finish()
    }
    return
  }
  if (op === 'check' && receiver) link.send('echo', data)
  if (op === 'echo' && !receiver && data === round) {
    rtts.push(performance.now() - stamp)
    if (++round < 50) ping()
    else {
      rtts.sort((a, b) => a - b)
      console.log('RTT ms p50', rtts[24].toFixed(1), 'p95', rtts[47].toFixed(1))
      offer()
    }
  }
  if (op === 'digest') expected = data
  if (op === 'file') files.receive(data)
  if (op === 'done' && receiver) {
    link.send('ack')
    setTimeout(finish, 500)
  }
  if (op === 'ack' && !receiver) finish()
}
link.onError = console.error
await link.start()
console.log('Waiting for the second tester. Close all other Span instances.')
