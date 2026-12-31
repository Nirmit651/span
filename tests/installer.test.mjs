import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractFile } from '@electron/asar'
import { archiveApp, macDevelopmentIdentity } from '../scripts/installer.mjs'
import { nativePath } from '../src/native-path.ts'

test('installer integrity covers the app while native helpers stay at fixed paths', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'span archive-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = join(root, 'payload')
  const dist = join(source, 'dist')
  mkdirSync(dist, { recursive: true })
  const hashes = []
  for (const text of ['first', 'other']) {
    const res = join(root, text)
    mkdirSync(res)
    writeFileSync(join(dist, 'main.cjs'), text)
    hashes.push(await archiveApp(source, res))
    const archive = join(res, 'app.asar')
    assert.equal(extractFile(archive, 'dist/main.cjs').toString(), text)
    for (const name of ['input', 'service.node', 'input.exe']) {
      assert.equal(nativePath(name, join(archive, 'dist')), join(res, 'native', name))
      assert.equal(nativePath(name, dist), join(dist, name))
    }
  }
  assert.notEqual(hashes[0], hashes[1])
})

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
