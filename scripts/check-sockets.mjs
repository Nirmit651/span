// Inspect only the test process tree, so Bonjour and other apps don't affect the result.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import assert from 'node:assert/strict'
if (process.platform !== 'darwin') throw Error('This check uses macOS lsof')
const profile = mkdtempSync(join(tmpdir(), 'span-socket-test-'))
const child = spawn(electron, ['.', '--span-test', '--user-data-dir=' + profile], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const ports = new Set()
let passed = false
let log = ''
function sample() {
  const own = new Set(
    execFileSync('/bin/ps', ['-ax', '-o', 'pid=,ppid='], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((s) => s.trim().split(/\s+/))
      .filter(([, p]) => Number(p) === child.pid)
      .map(([pid]) => pid),
  )
  own.add(String(child.pid))
  const { stdout: rows, error } = spawnSync(
    '/usr/sbin/lsof',
    ['-a', '-nP', '-iUDP', '-Fpn', '-p', [...own].join(',')],
    { encoding: 'utf8' },
  )
  if (error) throw error
  let pid
  for (const row of rows.split('\n')) {
    if (row.startsWith('p')) pid = row.slice(1)
    const m = row.match(/^n.*?:(5353|47622|47623)(?:->|$)/)
    if (m && own.has(pid)) ports.add(Number(m[1]))
  }
}
child.stdout.on('data', (chunk) => {
  log += chunk.toString()
  if (chunk.toString().includes('"sender":false') && !log.includes('Verified movement')) sample()
  if (log.includes('Verified movement')) passed = true
})
child.on('close', (code) => {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  console.log('Observed Span test UDP ports', [...ports].sort(), 'decoded movement', passed)
  if (!passed) console.error(log.slice(-300))
  assert.equal(code, 0)
  assert.ok(passed && ports.has(47622) && ports.has(47623))
  assert.ok(!ports.has(5353), 'Unexpected mDNS listener')
})
