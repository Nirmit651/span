import { createHash } from 'node:crypto'
type Content = { kind: 'text' | 'png'; value: string }
// null marks a local clipboard that must neither be sent nor replaced.
type Snapshot = Content | undefined | null
export function sensitive(formats: string[]) {
  return formats.some((f) =>
    /concealed|transient|password|sensitive|excludeclipboard|canincludeinclipboardhistory|canuploadtocloud|1password|keepass|file-url|filedrop|hdrop/i.test(
      f,
    ),
  )
}
export function validContent(c: Content) {
  if (!c || typeof c.value !== 'string' || !c.value) return false
  if (c.kind === 'text') return Buffer.byteLength(c.value) <= 512 * 1024
  if (c.kind !== 'png' || c.value.length > 5 * 1024 * 1024) return false
  const b = Buffer.from(c.value, 'base64')
  return (
    b.length >= 33 &&
    b.toString('base64') === c.value &&
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    b.readUInt32BE(8) === 13 &&
    b.toString('latin1', 12, 16) === 'IHDR' &&
    b.readUInt32BE(16) > 0 &&
    b.readUInt32BE(20) > 0 &&
    b.readUInt32BE(16) * b.readUInt32BE(20) <= 12000000 &&
    b.readUInt32BE(16) <= 8192 &&
    b.readUInt32BE(20) <= 8192
  )
}
const digest = (c: Snapshot) =>
  c ? createHash('sha256').update(c.kind).update(c.value).digest('hex') : ''
export class ClipboardSync {
  read: () => Promise<Snapshot>
  write: (c: Content) => Promise<void>
  send: (data: unknown) => void
  last = ''
  active = true
  running = false
  pending: any
  initialized = false
  counter = 0
  seen = 0
  constructor(
    read: ClipboardSync['read'],
    write: ClipboardSync['write'],
    send: ClipboardSync['send'],
  ) {
    this.read = read
    this.write = write
    this.send = send
  }
  async run(data?: any) {
    if (this.running) {
      if (data) this.pending = data
      return
    }
    this.running = true
    try {
      if (!this.initialized) {
        this.last = digest(await this.read())
        this.initialized = true
      } else if (data) await this.receive(data)
      else await this.poll()
      while (this.active && this.pending) {
        const next = this.pending
        this.pending = undefined
        await this.receive(next)
      }
    } finally {
      this.running = false
    }
  }
  private async poll() {
    const c = await this.read(),
      now = digest(c)
    if (this.last === now) return
    this.last = now
    if (this.active && c && validContent(c))
      this.send({ content: c, seq: ++this.counter, seen: this.seen })
  }
  private async receive(data: any) {
    if (
      !data ||
      !Number.isSafeInteger(data.seq) ||
      data.seq <= this.seen ||
      !validContent(data.content)
    )
      return
    this.seen = data.seq
    // Prefer a concurrent local copy over an in-flight update, including between polls.
    if (data.seen !== this.counter || digest(data.content) === this.last) return
    const current = await this.read()
    if (current === null || digest(current) !== this.last) return
    if (!this.active) return
    await this.write(data.content)
    this.last = digest(await this.read())
  }
}
