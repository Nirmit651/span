import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { profile } from '../src/profile.ts'

test('secure profile ignores superseded writes, times out safely and forgets pending saves', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'span-profile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'device.dat')
  const jobs = []
  const storage = {
    encryptStringAsync: () => new Promise((resolve) => jobs.push(resolve)),
    decryptStringAsync: async (b) => ({ result: JSON.stringify({ stored: b.toString() }) }),
  }
  const p = profile(path, storage)
  assert.equal(await p.load(), undefined)
  const old = p.save('first'),
    latest = p.save('last')
  jobs[1](Buffer.from('sealed'))
  await latest
  jobs[0](Buffer.from('stale'))
  await old
  assert.deepEqual(await p.load(), { stored: 'sealed' })
  const locked = profile(path, { ...storage, decryptStringAsync: () => new Promise(() => {}) }, 10)
  await assert.rejects(locked.load(), /unavailable/)
  assert.deepEqual(await p.load(), { stored: 'sealed' })
  await assert.rejects(profile(path, storage, 10).save('timeout'), /unavailable/)
  jobs[2](Buffer.from('late'))
  assert.equal(readFileSync(path, 'utf8'), 'sealed')
  const writing = p.save('never')
  p.forget()
  jobs[3](Buffer.from('forgotten'))
  await writing
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(path + '.new'), false)
})
