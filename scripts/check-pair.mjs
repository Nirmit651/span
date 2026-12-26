// Run on two hosts with Span closed. Only test messages are accepted.
import { Link, identity, shouldDial } from '../src/link.ts'
import { createInterface } from 'node:readline'
import { performance } from 'node:perf_hooks'
import { randomBytes, createHash } from 'node:crypto'
import { Transfer } from '../src/files.ts'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
if (process.argv.slice(2).length > 1) throw Error('Choose one diagnostic mode at a time.')
const rl = createInterface({ input: process.stdin, output: process.stdout })
const link = new Link(await identity())
const reverse = process.argv.includes('--reverse-motion')
const fromPC = process.argv.includes('--motion-from-pc')
const motion = reverse || fromPC || process.argv.includes('--motion')
const sendsMotion = fromPC ? !link.mac : link.mac
const sent = [],
  arrivals = []
const phases = reverse ? [1, 2, 3, 2, 1] : ['baseline', 'echo', 'paced', 'echo', 'baseline']
const length = 400
const samples = phases.length * length
let probeTimer
let clock
const root = mkdtempSync(join(tmpdir(), 'span-check-'))
const path = join(root, 'pattern.bin')
writeFileSync(path, randomBytes(512 * 1024))
const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const files = new Transfer((op, data) => link.send(op, data))
const cleanup = () => {
  clearInterval(probeTimer)
  clock?.stdin.end()
  files.cancel(false)
  link.close()
  rl.close()
  rmSync(root, { recursive: true, force: true })
}
const alarm = setTimeout(() => {
  console.error('Timed out', { sent: sent.length, received: arrivals.length })
  process.exitCode = 1
  cleanup()
}, 120000)
const finish = () => {
  clearTimeout(alarm)
  cleanup()
}
process.once('SIGINT', finish)
// In an interactive terminal readline consumes Ctrl+C before the process does.
rl.once('SIGINT', finish)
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
// Drive the Windows sender from the same one-shot timer as desktop control.
// Never issue a track, sample or input command.
function reverseProbe() {
  clock = spawn('dist/input.exe')
  const failed = () => {
    if (!link.enabled) return
    console.error('Windows timer unavailable. Build the input helper first.')
    process.exitCode = 1
    finish()
  }
  clock.on('error', failed)
  clock.stdin.on('error', failed)
  let pulses = 0
  createInterface({ input: clock.stdout }).on('line', (line) => {
    if (!link.enabled) return
    if (line === 'pulse') {
      const i = sent.length
      if (++pulses === phases[Math.floor(i / length)]) {
        pulses = 0
        const now = performance.now()
        sent.push(now)
        const ok = link.send('motion-probe', {
          i,
          at: now - sent[0],
          x: i / samples,
          y: 0.5,
          type: 'move',
          button: 0,
        })
        if (!ok) {
          console.error('Disconnected during probe at', i)
          process.exitCode = 1
          return finish()
        }
        if (sent.length % length === 0)
          console.log('Sent', sent.length, 'after', Math.round(now - sent[0]), 'ms')
      }
    } else if (line !== 'available') return failed()
    if (sent.length < samples) clock.stdin.write('pulse\n')
  })
}
function reverseReport() {
  const received = arrivals.map((t) => t - arrivals[0])
  for (const [index, ticks] of phases.entries()) {
    const start = index * length
    const end = start + length - 1
    const duration = sent[end] - sent[start]
    const excess = []
    for (let i = start + 1; i <= end; i++) {
      excess.push(received[i] - received[i - 1] - (sent[i] - sent[i - 1]))
    }
    const late = excess.filter((ms) => ms > 20)
    console.log(
      ticks,
      'ticks, mean send ms',
      (duration / (length - 1)).toFixed(2),
      'late/s',
      ((1000 * late.length) / duration).toFixed(2),
      'excess over 20 ms summed per second',
      ((1000 * late.reduce((a, b) => a + b, 0)) / duration).toFixed(1),
      'peak ms',
      Math.max(...excess).toFixed(1),
    )
  }
  writeFileSync('dist/check-reverse.json', JSON.stringify({ sent, received }))
  link.send('motion-done')
  setTimeout(finish, 500)
}
link.onState = () => {
  if (!link.enabled) return
  if (link.online && !connected) {
    connected = true
    if (motion) {
      if (reverse) {
        alarm.refresh()
        console.log('Connected. Measuring synthetic Windows to Mac packet spacing.')
        if (!link.mac) reverseProbe()
        return
      }
      console.log('Connected. Measuring synthetic packet spacing from', fromPC ? 'Windows' : 'Mac')
      if (sendsMotion) {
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
  if (reverse) {
    if (!link.mac && op === 'motion-done' && sent.length === samples) return finish()
    if (
      !link.mac ||
      op !== 'motion-probe' ||
      arrivals.length >= samples ||
      data?.i !== arrivals.length ||
      !Number.isFinite(data.at) ||
      data.at < 0 ||
      data.at > 120000 ||
      (sent.length && data.at <= sent.at(-1))
    )
      return
    arrivals.push(performance.now())
    sent.push(data.at)
    if (arrivals.length % length === 0)
      console.log(
        'Received',
        arrivals.length,
        'after',
        Math.round(arrivals.at(-1) - arrivals[0]),
        'ms',
      )
    if (arrivals.length === samples) reverseReport()
    return
  }
  if (motion) {
    if (
      !sendsMotion &&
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
      sendsMotion &&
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
      mkdirSync('dist', { recursive: true })
      writeFileSync(
        fromPC ? 'dist/check-motion-from-pc.json' : 'dist/check-motion.json',
        JSON.stringify({ sent: sent.map((t) => t - sent[0]), received: data }),
      )
      link.send('motion-done')
      setTimeout(finish, 500)
    }
    if (!sendsMotion && op === 'motion-done') {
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
