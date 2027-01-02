import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractFile } from '@electron/asar'
import { archiveApp, macDevelopmentIdentity, windowsManifest } from '../scripts/installer.mjs'
import { nativePath } from '../src/native-path.ts'
import { msiSource } from '../scripts/windows-msi.mjs'

test('Windows setup keeps the runtime together with per-user desktop and Start shortcuts', (t) => {
  const app = mkdtempSync(join(tmpdir(), 'span-msi-'))
  t.after(() => rmSync(app, { recursive: true, force: true }))
  mkdirSync(join(app, 'resources'))
  writeFileSync(join(app, 'resources', 'app.asar'), 'data')
  assert.throws(() => msiSource(app, '1.2.3'), /Missing Span.exe/)
  writeFileSync(join(app, 'Span.exe'), 'exe')
  const { xml, files } = msiSource(app, '1.2.3')
  assert.deepEqual([...files.values()].sort(), ['Span.exe', 'resources/app.asar'])
  assert.equal(xml.includes(app), false)
  assert.match(xml, /InstallScope="perUser" InstallPrivileges="limited"/)
  assert.match(xml, /<MajorUpgrade AllowSameVersionUpgrades="yes" DowngradeErrorMessage=/)
  assert.match(xml, /<Icon Id="SpanIcon.ico" SourceFile="Span.ico"/)
  assert.match(xml, /Id="LocalAppDataFolder"><Directory Id="APPDIR" Name="Span"/)
  for (const folder of ['DesktopFolder', 'ProgramMenuFolder'])
    assert.ok(xml.includes(`Directory="${folder}" Name="Span" Target="[APPDIR]Span.exe"`))
  assert.throws(() => msiSource(app, '1.2.3"'), /Invalid MSI version/)
  writeFileSync(join(app, 'bad&name'), 'data')
  assert.throws(() => msiSource(app, '1.2.3'), /Unexpected MSI filename/)
})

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
    for (const name of ['input', 'service.node', 'playback-display', 'input.exe']) {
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

test('Store packages require their own identity and a valid Store version', () => {
  const store = {
    SPAN_STORE_NAME: 'Example.Span',
    SPAN_STORE_PUBLISHER: 'CN=Example & Co',
    SPAN_STORE_DISPLAY_NAME: 'A < B',
    SPAN_STORE_TITLE: 'Span "Preview"',
    SPAN_STORE_VERSION: '1.0.1.0',
  }
  const render = (overrides) => windowsManifest('0.1.0', false, true, { ...store, ...overrides })
  const xml = render()
  assert.match(xml, /Name="Example.Span" Version="1.0.1.0"/)
  assert.match(xml, /Publisher="CN=Example &amp; Co"/)
  assert.ok(xml.includes('<PublisherDisplayName>A &lt; B</PublisherDisplayName>'))
  assert.equal(xml.split('Span &quot;Preview&quot;').length, 3)
  assert.doesNotMatch(xml, /Development|@[A-Z_]+@/)
  for (const key of Object.keys(store)) assert.throws(() => render({ [key]: '' }))
  for (const version of ['0.1.0.0', '1.0.0.1', '1.0.0', '1.65536.0.0', '1.03.0.0'])
    assert.throws(() => render({ SPAN_STORE_VERSION: version }), /version/)
  assert.throws(() => render({ SPAN_STORE_NAME: 'invalid name' }))
  assert.throws(() => render({ SPAN_STORE_PUBLISHER: 'Example' }))
  assert.throws(() => windowsManifest('0.1.0', true, true, store))
  assert.match(windowsManifest('0.1.0', false, false, store), /Publisher="CN=Span Development"/)
})

test('public package modes reject mixed signing or staging flags before packaging', () => {
  for (const mode of ['--preview', '--store']) {
    for (const flag of ['--signed', '--stage', '--portable']) {
      const result = spawnSync(
        process.execPath,
        ['scripts/package.mjs', '--installer', mode, flag],
        {
          encoding: 'utf8',
        },
      )
      assert.equal(result.status, 1)
      assert.match(result.stderr, /Invalid installer flags/)
    }
  }
})

test('release preflight lists missing settings without signing or printing their values', () => {
  const env = {
    ...process.env,
    SPAN_MAC_IDENTITY: 'invalid-value',
    SPAN_NOTARY_PROFILE: '',
    SPAN_WIN_THUMBPRINT: 'invalid-value',
    SPAN_WIN_PUBLISHER: '',
    SPAN_TIMESTAMP_URL: 'invalid-value',
  }
  const result = spawnSync(process.execPath, ['scripts/check-release.mjs'], {
    env,
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stderr, /invalid-value/)
  if (process.platform === 'darwin') {
    assert.match(result.stderr, /SPAN_MAC_IDENTITY/)
    assert.match(result.stderr, /SPAN_NOTARY_PROFILE/)
  } else if (process.platform === 'win32' && process.arch === 'x64') {
    assert.match(result.stderr, /SPAN_WIN_THUMBPRINT/)
    assert.match(result.stderr, /SPAN_WIN_PUBLISHER/)
    assert.match(result.stderr, /SPAN_TIMESTAMP_URL/)
  } else assert.match(result.stderr, /requires Windows x64/)
})

test('signed packaging never falls back to an unsigned build', () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('SPAN_')),
  )
  for (const flags of [['--signed'], ['--notarize'], ['--sign'], ['--refresh'], ['--msi']]) {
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
