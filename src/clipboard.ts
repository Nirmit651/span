import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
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
    if (!this.active) return
    if (
      data !== undefined &&
      (!Number.isSafeInteger(data?.seq) ||
        data.seq <= this.seen ||
        !Number.isSafeInteger(data.seen) ||
        data.seen < 0 ||
        !validContent(data.content))
    )
      return
    if (this.running) {
      if (data && (!this.pending || data.seq > this.pending.seq)) this.pending = data
      return
    }
    this.running = true
    try {
      do {
        // Another app can briefly own the clipboard. Recheck the local revision
        // on each attempt so a retry cannot overwrite a newer local copy.
        for (let attempt = 0; this.active; attempt++) {
          try {
            if (!this.initialized) {
              if (this.version) this.revision = await this.version()
              else this.last = digest(await this.read())
              if (!this.active) return
              this.initialized = true
              this.status('ready')
            } else if (!data) await this.poll()
            if (data && data.seq > this.seen) {
              await this.receive(data)
              this.seen = data.seq
            }
            break
          } catch (err) {
            if (!this.active) return
            if (attempt >= 2) throw err
            await wait(attempt ? 120 : 40)
          }
        }
        data = this.pending
        this.pending = undefined
      } while (this.active && data)
    } finally {
      this.running = false
    }
  }
  private async poll() {
    const revision = await this.version?.()
    if (!this.active || (this.version && revision === this.revision)) return
    let c = await this.read()
    // An empty read can precede a delayed clipboard payload at the same revision.
    if (this.active && this.version && c === undefined) {
      await wait(40)
      if (!this.active) return
      c = await this.read()
    }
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
    const revision = await this.version?.()
    if (!this.active) return
    const written = await this.read()
    // A copy between the native write and counter query belongs to the user.
    // Leave it for the next poll. The OS can re-encode an image on write.
    if (
      !this.active ||
      written?.kind !== data.content.kind ||
      (written?.kind === 'text' &&
        written.value.replaceAll('\r\n', '\n') !== data.content.value.replaceAll('\r\n', '\n'))
    )
      return
    if (this.version) this.revision = revision
    else this.last = digest(written)
    if (this.active) this.status('received')
  }
}
