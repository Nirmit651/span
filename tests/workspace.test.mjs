import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('workspace controls and icon references have unique targets', () => {
  const html = readFileSync(new URL('../ui/desk.html', import.meta.url), 'utf8')
  const ids = new Set()
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
    assert.ok(!ids.has(id), 'Duplicate id: ' + id)
    ids.add(id)
  }
  for (const [, id] of html.matchAll(/(?:href="#|aria-labelledby=")([^"]+)"/g))
    assert.ok(ids.has(id), 'Missing reference: ' + id)
})
