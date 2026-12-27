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
  private version?: () => Promise<number>
  private revision?: number
  status: (value: 'ready' | 'protected' | 'received' | 'sent') => void = () => {}
  counter = 0
  seen = 0
  constructor(
    read: ClipboardSync['read'],
    write: ClipboardSync['write'],
    send: ClipboardSync['send'],
    version?: () => Promise<number>,
  ) {
    this.read = read
    this.write = write
    this.send = send
    this.version = version
  }
  async run(data?: any) {
    if (this.running) {
      if (data) this.pending = data
      return
    }
    this.running = true
    try {
      if (!this.initialized) {
        // Native counters detect a deliberate re-copy of the same bytes. Take
        // only the counter at opt-in, never send the pre-existing contents.
        if (this.version) this.revision = await this.version()
        else this.last = digest(await this.read())
        if (!this.active) return
        this.initialized = true
        this.status('ready')
        if (data) await this.receive(data)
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
    const revision = await this.version?.()
    if (!this.active || (this.version && revision === this.revision)) return
    const c = await this.read()
    if (!this.active || (this.version && (await this.version()) !== revision)) return
    if (!this.active) return
    this.revision = revision
    const now = digest(c)
    if (!this.version && this.last === now) return
    this.last = now
    if (c && validContent(c)) {
      this.send({ content: c, seq: ++this.counter, seen: this.seen })
      this.status('sent')
    } else this.status(c === null ? 'protected' : 'ready')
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
    if (data.seen !== this.counter || !this.active) return
    const current = await this.read()
    if (!this.active) return
    if (current === null) return this.status('protected')
    if (this.version ? (await this.version()) !== this.revision : digest(current) !== this.last)
      return
    if (!this.active) return
    if (digest(current) === digest(data.content)) return this.status('received')
    await this.write(data.content)
    if (!this.active) return
    if (this.version) this.revision = await this.version()
    else this.last = digest(await this.read())
    if (this.active) this.status('received')
  }
}
