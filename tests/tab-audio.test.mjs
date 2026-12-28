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
  client.send(Buffer.concat([header(1), bytes]))
  client.send(header(1))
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
for (const size of [10, 3840, 3845])
  test('tab audio rejects invalid packet size ' + size, async (t) => {
    const f = await fixture(t)
    const client = f.socket()
    await once(client, 'open')
    client.send(Buffer.alloc(size))
    assert.equal(await f.ended, true)
    assert.deepEqual(f.received, [])
  })

function header(id) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(id)
  return bytes
}

test('five requests share one panel, ignore retired packets and close independently', async (t) => {
  const ready = Promise.withResolvers()
  let opened = 0
  const open = (url) => {
    opened++
    ready.resolve(new URL(url))
  }
  const events = []
  const minimized = []
  function add(i) {
    const close = tabBridge(
      resolve('ui'),
      open,
      (b) => events.push([i, b[0]]),
      (failed) => events.push([i, failed]),
      undefined,
      'Window ' + i,
      open,
      (tag) => minimized.push(tag),
    )
    t.after(close)
    return close
  }
  const close = [1, 2, 3, 4, 5].map(add)
  const url = await ready.promise
  const ws = new WebSocket('ws://' + url.host + '/audio', url.hash.slice(1), { origin: url.origin })
  t.after(() => ws.terminate())
  const messages = []
  const next = (count) =>
    new Promise((resolve) => {
      const check = () => {
        if (messages.length >= count) {
          ws.off('message', check)
          resolve()
        }
      }
      ws.on('message', check)
      check()
    })
  ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
  await next(5)
  assert.deepEqual(
    messages,
    [1, 2, 3, 4, 5].map((id) => ({ id, label: 'Window ' + id })),
  )
  close[2]()
  add(6)
  await next(7)
  assert.deepEqual(messages.slice(5), [{ remove: 3 }, { id: 6, label: 'Window 6' }])
  assert.equal(opened, 1)
  assert.deepEqual(minimized, [])
  for (const id of [1, 2, 3, 4, 5, 6]) ws.send(Buffer.concat([header(id), Buffer.alloc(3840, id)]))
  ws.send(header(1))
  await next(8)
  assert.equal(minimized.length, 1)
  assert.match(minimized[0], /^[a-f0-9]{16}$/)
  assert.deepEqual(events, [
    [1, 1],
    [2, 2],
    [4, 4],
    [5, 5],
    [6, 6],
    [1, false],
  ])
  const cancel = add(7)
  await next(9)
  assert.equal(minimized.length, 1)
  cancel()
  await next(10)
  assert.deepEqual(minimized, [minimized[0], minimized[0]])
  const done = once(ws, 'close')
  ws.close()
  await done
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(events.slice(6), [
    [2, false],
    [4, false],
    [5, false],
    [6, false],
  ])
})
