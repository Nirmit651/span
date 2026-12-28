import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { macDevelopmentIdentity } from '../scripts/installer.mjs'

test('a configured development fingerprint is exact and cannot request ad hoc signing', (t) => {
  const key = 'SPAN_MAC_DEV_IDENTITY'
  const before = process.env[key]
  t.after(() => {
    if (before === undefined) delete process.env[key]
    else process.env[key] = before
  })
  process.env[key] = 'ac'.repeat(20)
  assert.equal(macDevelopmentIdentity(), process.env[key])
  for (const invalid of ['', '-', 'Span Local Development', 'a'.repeat(39)]) {
    process.env[key] = invalid
    assert.throws(macDevelopmentIdentity, /fingerprint/)
  }
})

test('signed packaging never falls back to an unsigned build', () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('SPAN_')),
  )
  for (const flags of [['--signed'], ['--notarize'], ['--sign'], ['--refresh']]) {
    const result = spawnSync(process.execPath, ['scripts/package.mjs', '--installer', ...flags], {
      env,
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /SPAN_MAC_IDENTITY|SPAN_WIN_THUMBPRINT|Invalid installer flags/)
  }
})
test('MSIX logo assets have the declared pixel dimensions', () => {
  for (const size of [44, 50, 150]) {
    const png = readFileSync('assets/span-' + size + '.png')
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
  }
})
