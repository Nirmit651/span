import { clipboard, ClipboardItem, nativeImage } from 'electron'
import { ClipboardSync, sensitive } from './clipboard.ts'

export function systemClipboard(send: ClipboardSync['send'], version?: () => Promise<number>) {
  return new ClipboardSync(
    async () => {
      const items = await clipboard.read()
      if (sensitive(items.flatMap((i) => i.types))) return null
      for (const item of items) {
        if (item.types.includes('image/png')) {
          const blob = await item.getType('image/png')
          if (blob.size > 3900000) return null
          return { kind: 'png', value: Buffer.from(await blob.arrayBuffer()).toString('base64') }
        }
        if (item.types.includes('text/plain')) {
          const blob = await item.getType('text/plain')
          if (blob.size > 512 * 1024) return null
          return { kind: 'text', value: await blob.text() }
        }
      }
      if (items.length) return null
    },
    async (c) => {
      if (c.kind === 'text') await clipboard.writeText(c.value)
      else {
        const blob = new Blob([Uint8Array.from(Buffer.from(c.value, 'base64'))], {
          type: 'image/png',
        })
        await clipboard.write([new ClipboardItem({ 'image/png': blob })])
      }
    },
    send,
    version,
  )
}

// Hosted runners have disposable clipboards. Never run this on a development machine.
export async function checkClipboard(version: () => Promise<number>) {
  const text = 'Span • 東京 ☃'
  const png = nativeImage
    .createFromBitmap(Buffer.alloc(8 * 8 * 4, 255), { width: 8, height: 8 })
    .toPNG()
  let sent: any
  const sync = systemClipboard((packet) => {
    sent = packet
  }, version)
  await clipboard.writeText(text)
  await sync.run()
  if (sent) throw Error('Sent initial clipboard')
  await clipboard.writeText(text)
  await sync.run()
  if (sent?.content?.value !== text) throw Error('Native first re-copy failed')
  await sync.run({ content: { kind: 'png', value: png.toString('base64') }, seq: 1, seen: 1 })
  const image = await sync.read()
  if (
    image?.kind !== 'png' ||
    nativeImage.createFromBuffer(Buffer.from(image.value, 'base64')).getSize().width !== 8
  )
    throw Error('Native PNG round trip failed')
  sent = undefined
  await sync.run()
  if (sent) throw Error('Echoed incoming image')
  await sync.run({ content: { kind: 'text', value: text }, seq: 2, seen: 1 })
  if ((await clipboard.readText()) !== text) throw Error('Native text write failed')
  console.log('Verified OS Unicode text and PNG writes, reads and echo suppression')
  // Exercise the OS-native privacy marker alongside real text. Only test runners
  // have a disposable clipboard. Do not print the clipboard contents on failure.
  const marker =
    process.platform === 'darwin'
      ? 'org.nspasteboard.ConcealedType'
      : 'ExcludeClipboardContentFromMonitorProcessing'
  await clipboard.write([
    new ClipboardItem({
      'text/plain': new Blob(['disposable'], { type: 'text/plain' }),
      ['electron application/osclipboard;format="' + marker + '"']: new Blob([
        new Uint8Array([1, 0, 0, 0]),
      ]),
    }),
  ])
  if ((await sync.read()) !== null) throw Error('OS privacy marker unavailable')
  await sync.run()
  await sync.run({ content: { kind: 'text', value: 'incoming' }, seq: 3, seen: 1 })
  if (sent || (await clipboard.readText()) !== 'disposable')
    throw Error('Protected copy changed or sent')
  console.log('Verified native privacy marker prevents sending and overwriting')
}
