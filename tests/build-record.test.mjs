import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordBuild } from '../scripts/build-record.mjs'

test('build records distinguish payload changes without including paths or file contents', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'span-record-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = () =>
    recordBuild(dir, join(dir, 'records'), 'win32', '1', '2', ['Span.exe', 'main.cjs'])
  writeFileSync(join(dir, 'Span.exe'), 'abc')
  writeFileSync(join(dir, 'main.cjs'), 'sample code')
  const first = await save()
  assert.equal(await save(), first)
  writeFileSync(join(dir, 'main.cjs'), 'updated')
  assert.notEqual(await save(), first)
  const content = readFileSync(first, 'utf8')
  assert.ok(!content.includes('span-record-') && !content.includes('sample code'))
  assert.equal(
    JSON.parse(content).sha256['Span.exe'],
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})
