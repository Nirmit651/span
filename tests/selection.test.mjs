import test from 'node:test'
import assert from 'node:assert/strict'
import { explorerSelection, forwardedSelection } from '../src/selection.ts'
test('Explorer shortcut preserves individual Unicode selections, never implicit paths or switches', () => {
  const request = ['span.exe', '--send-with-span', '--']
  const files = ['C:\\Pictures\\a & b.jpg', 'D:\\example\\猫.txt']
  assert.deepEqual(explorerSelection([...request, ...files]), files)
  assert.deepEqual(forwardedSelection({ selection: files }), files)
  for (const selection of [null, files[0], {}, [files[0], 42], new Array(257).fill(files[0])]) {
    assert.deepEqual(forwardedSelection({ selection }), [])
  }
  assert.deepEqual(explorerSelection(['span.exe', ...files]), [])
  for (const invalid of [
    'relative',
    '--test',
    '\\\\server\\share',
    'C:\\file:stream',
    'C:\\a\nb',
  ]) {
    assert.deepEqual(explorerSelection([...request, ...files, invalid]), [])
    assert.deepEqual(forwardedSelection({ selection: [...files, invalid] }), [])
  }
  assert.deepEqual(explorerSelection([...request, ...Array(257).fill(files[0])]), [])
})
