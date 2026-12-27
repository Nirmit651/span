import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { WebSocket } from 'ws'
import { tabBridge, browserPath } from '../src/tab-audio.ts'

async function fixture(t) {
  const ready = Promise.withResolvers(),
    ended = Promise.withResolvers()
  const received = []
  const close = tabBridge(
    resolve('ui'),
    (url) => ready.resolve(new URL(url)),
    (p) => received.push(p),
    ended.resolve,
  )
  t.after(close)
  const url = await ready.promise
  const socket = (key = url.hash.slice(1), origin = url.origin) => {
    const ws = new WebSocket('ws://' + url.host + '/audio', key, { origin, handshakeTimeout: 2000 })
    ws.on('error', () => {})
    t.after(() => ws.terminate())
    return ws
  }
  return { received, close, url, socket, ended: ended.promise }
}
test('the chooser accepts only the one local session, never browser paths from input', async (t) => {
  const f = await fixture(t)
  assert.equal(browserPath('/tmp/anything'), undefined)
  assert.equal(f.url.hostname, '127.0.0.1')
  for (const file of ['/', '/tab.js', '/stereo.js']) {
    const res = await fetch(f.url.origin + file)
    assert.ok(res.ok)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    assert.ok(!(await res.text()).includes(f.url.hash.slice(1)))
  }
  assert.equal((await fetch(f.url.origin + '/main.cjs')).status, 404)
  for (const args of [['wrong'], [undefined, 'https://example.com']]) {
    const bad = f.socket(...args)
    await once(bad, 'error')
  }
  const client = f.socket()
  await once(client, 'open')
  const second = f.socket()
  await once(second, 'error')
  const bytes = Buffer.alloc(3840, 3)
  client.send(bytes)
  client.send('stop')
  assert.equal(await f.ended, false)
  assert.deepEqual(f.received, [bytes])
})
test('closing a share revokes the audio socket and pending setup', async (t) => {
  const f = await fixture(t)
  const client = f.socket()
  await once(client, 'open')
  const ended = once(client, 'close')
  f.close()
  f.close()
  await ended
  await assert.rejects(fetch(f.url.origin))
  assert.deepEqual(f.received, [])
})
for (const size of [10, 3841])
  test('tab audio rejects invalid packet size ' + size, async (t) => {
    const f = await fixture(t)
    const client = f.socket()
    await once(client, 'open')
    client.send(Buffer.alloc(size))
    assert.equal(await f.ended, true)
    assert.deepEqual(f.received, [])
  })
