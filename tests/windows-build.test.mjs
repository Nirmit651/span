import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildInput } from '../scripts/windows-input.mjs'
import { refreshWindows } from '../scripts/windows-refresh.mjs'
import { recordBuild } from '../scripts/build-record.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'span build-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const name of ['dist', 'native', 'scripts', 'out/Span/resources/app/dist'])
    mkdirSync(join(root, name), { recursive: true })
  return root
}

test('Windows helper reuse requires matching native sources, compiler, flags and output', (t) => {
  const root = fixture(t)
  const put = (file, value) => writeFileSync(join(root, file), value)
  for (const file of [
    'native/windows.cpp',
    'native/common.hpp',
    'native/windows-audio.hpp',
    'scripts/windows.cmd',
    'scripts/windows-input.mjs',
  ])
    put(file, 'original')
  let n = 0
  const compile = () => put('dist/input.exe', 'build ' + ++n)
  const build = (compiler = 'msvc') => buildInput(root, compiler, compile)
  build()
  put('dist/main.cjs', 'UI changed')
  build()
  assert.equal(n, 1)
  for (const file of [
    'native/windows.cpp',
    'native/common.hpp',
    'native/windows-audio.hpp',
    'scripts/windows-input.mjs',
    'scripts/windows.cmd',
    'dist/input.exe',
    'dist/input.build',
  ]) {
    const before = n
    put(file, 'different')
    build()
    build()
    assert.equal(n, before + 1, file)
  }
  const before = n
  build('zig')
  build('zig')
  assert.equal(n, before + 1)
  buildInput(root, 'zig', compile, true)
  assert.equal(n, before + 2)
  rmSync(join(root, 'dist/input.exe'))
  assert.throws(
    () =>
      buildInput(root, 'zig', () => {
        throw Error('Compiler failed')
      }),
    /Compiler failed/,
  )
  build('zig')
  assert.equal(n, before + 3)
  rmSync(join(root, 'dist/input.build'))
  mkdirSync(join(root, 'dist/input.build'))
  assert.throws(() => build('zig'), /regular file/)
  assert.equal(n, before + 3)
})

test('Windows app refresh leaves both executable files intact and rejects incompatible updates', async (t) => {
  const root = fixture(t)
  const app = join(root, 'out/Span')
  const dist = 'resources/app/dist/'
  const files = ['main.cjs', 'input.exe']
  const inventory = ['Span.exe', 'resources/app/package.json', ...files.map((file) => dist + file)]
  const info = ['win32', '1.0', '45', inventory]
  for (const file of inventory) writeFileSync(join(app, file), 'original')
  writeFileSync(join(root, 'dist/input.exe'), 'original')
  writeFileSync(join(root, 'dist/main.cjs'), 'new')
  const contents = () => readFileSync(join(app, dist, 'main.cjs'), 'utf8')
  const refresh = () => refreshWindows(app, files, info, root)
  await assert.rejects(refresh(), /matching build record/)
  await recordBuild(app, join(root, 'out/build-records'), ...info)
  await assert.rejects(
    refreshWindows(app, files, ['win32', '1.0', '46', inventory], root),
    /matching build record/,
  )
  assert.equal(contents(), 'original')
  const exeStats = () =>
    ['Span.exe', dist + 'input.exe'].map((file) => {
      const { ino, mtimeNs, ctimeNs } = statSync(join(app, file), { bigint: true })
      return [ino, mtimeNs, ctimeNs]
    })
  const before = exeStats()
  await refresh()
  await refresh()
  assert.equal(contents(), 'new')
  assert.deepEqual(exeStats(), before)
  writeFileSync(join(root, 'dist/main.cjs'), 'later')
  writeFileSync(join(root, 'dist/input.exe'), 'new helper')
  await assert.rejects(refresh(), /helper changed/)
  assert.equal(contents(), 'new')
  assert.deepEqual(exeStats(), before)
  writeFileSync(join(app, 'Span.exe'), 'unexpected')
  await assert.rejects(refresh(), /matching build record/)
  assert.equal(contents(), 'new')
})
