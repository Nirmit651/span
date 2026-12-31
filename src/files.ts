import type { BigIntStats } from 'node:fs'
import { validContent } from './clipboard.ts'
import { randomUUID } from 'node:crypto'
import { basename, join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import {
  openSync,
  closeSync,
  readSync,
  writeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmdirSync,
  rmSync,
  readdirSync,
  realpathSync,
  fstatSync,
} from 'node:fs'

type Entry = { name: string; size: number; dir: boolean }
type Mode = 'send' | 'offer' | 'receive' | 'ready'
const LIMIT = 512 * 1024 * 1024,
  CHUNK = 128 * 1024
export function validate(list: Entry[]) {
  if (!Array.isArray(list) || !list.length || list.length > 256) throw Error()
  const seen = new Map<string, boolean>()
  let size = 0
  for (const e of list) {
    if (
      !e ||
      typeof e.name !== 'string' ||
      e.name.length > 200 ||
      typeof e.dir !== 'boolean' ||
      !Number.isSafeInteger(e.size) ||
      e.size < 0 ||
      (e.dir && e.size)
    )
      throw Error()
    const parts = e.name.split('/')
    for (const p of parts) {
      if (
        !p ||
        /[. ]$|[\x00-\x1f<>:"\\|?*\u202a-\u202e\u2066-\u2069]|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(
          p,
        )
      )
        throw Error()
    }
    const name = e.name.normalize('NFC').toLowerCase()
    if (seen.has(name) || (parts.length > 1 && !seen.get(name.slice(0, name.lastIndexOf('/')))))
      throw Error()
    seen.set(name, e.dir)
    size += e.size
    if (size > LIMIT) throw Error()
  }
  return size
}
// Keep file identity and modification times local. A later file at the same path
// is not the one the user offered, even when it has exactly the same size.
function version(s: BigIntStats) {
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
}
function manifest(paths: string[]) {
  const list: Entry[] = [],
    files: string[] = [],
    versions: string[] = []
  function add(file: string, name: string) {
    const stat = lstatSync(file, { bigint: true })
    if (list.length >= 256 || name.length > 200 || (!stat.isFile() && !stat.isDirectory()))
      throw Error()
    list.push({ name, dir: stat.isDirectory(), size: stat.isDirectory() ? 0 : Number(stat.size) })
    files.push(realpathSync(file))
    versions.push(version(stat))
    if (stat.isDirectory())
      for (const child of readdirSync(file)) add(join(file, child), name + '/' + child)
  }
  for (const f of paths) add(f, basename(f))
  validate(list)
  return { list, files, versions }
}
export class Transfer {
  // The peer chooses protocol IDs and could reuse one after cancellation.
  private offerNumber = 0
  private inFlight = 0
  private unrequested = 0
  private canQueue = false
  private pace?: NodeJS.Timeout
  id = ''
  mode?: Mode
  list: Entry[] = []
  paths: string[] = []
  root = ''
  total = 0
  done = 0
  index = 0
  offset = 0
  fd?: number
  private png?: Buffer
  private versions: string[] = []
  private onReady?: () => void
  timer?: NodeJS.Timeout
  send: (op: string, data: any) => boolean
  update = () => {}
  error = () => {}
  constructor(send: Transfer['send']) {
    this.send = send
  }
  state() {
    if (!this.mode) return
    return {
      offerNumber: this.offerNumber,
      mode: this.mode,
      name: this.list[0].name,
      count: this.list.length,
      total: this.total,
      done: this.done,
    }
  }
  cancel(notify = true) {
    this.onReady = undefined
    const id = this.id
    clearTimeout(this.timer)
    clearTimeout(this.pace)
    this.pace = undefined
    this.inFlight = this.unrequested = 0
    this.canQueue = false
    if (this.fd !== undefined) {
      closeSync(this.fd)
      this.fd = undefined
    }
    if (this.root) {
      try {
        rmSync(this.root, { recursive: true, force: true })
      } catch {}
    }
    this.png = undefined
    this.root = this.id = ''
    this.list = []
    this.paths = []
    this.versions = []
    this.mode = undefined
    this.total = this.index = this.done = this.offset = 0
    if (id && notify) this.send('file', { id, action: 'cancel' })
    this.update()
  }
  private tick(extended = false) {
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => this.cancel(),
      extended || this.mode === 'ready' ? 1800000 : 120000,
    )
    this.timer.unref()
    this.update()
  }
  private emit(action: string, payload?: unknown, edge = false) {
    this.canQueue = action === 'offer'
    if (
      !this.send('file', {
        action,
        id: this.id,
        payload,
        canQueue: this.canQueue || undefined,
        edge: edge || undefined,
      })
    )
      throw Error()
    this.tick()
  }
  // One bounded extension for an accepted item waiting behind another transfer.
  // Older peers don't advertise support and must never receive a new command.
  queue() {
    if (!this.canQueue || this.mode !== 'offer') return
    this.canQueue = false
    if (this.send('file', { id: this.id, action: 'queued' })) this.tick(true)
    else this.cancel(false)
  }
  prepare(paths: string[]) {
    if (this.mode) throw Error()
    const { list, files, versions } = manifest(paths)
    this.versions = versions
    this.total = validate(list)
    this.paths = files
    this.list = list
    this.mode = 'send'
    this.id = randomUUID()
  }
  publish(edge = false) {
    try {
      this.emit('offer', this.list, edge)
      return true
    } catch {
      this.cancel()
      this.error()
      return false
    }
  }
  offer(paths: string[]) {
    if (this.mode) return
    try {
      this.prepare(paths)
      this.publish()
    } catch {
      this.cancel()
      this.error()
    }
  }
  // Browser drags and pasted screenshots may have bytes but no filesystem path.
  offerPng(bytes: Uint8Array, edge = false) {
    if (this.mode) return
    try {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 3900000) throw Error()
      const png = Buffer.from(bytes)
      if (!validContent({ kind: 'png', value: png.toString('base64') })) throw Error()
      this.png = png
      this.total = png.length
      this.list = [{ name: 'Span image.png', size: png.length, dir: false }]
      this.mode = 'send'
      this.id = randomUUID()
      this.emit('offer', this.list, edge)
    } catch {
      this.cancel()
      this.error()
    }
  }
  accept(onReady?: () => void) {
    if (this.mode !== 'offer') return
    this.onReady = onReady
    try {
      this.root = mkdtempSync(join(tmpdir(), 'span-'))
      this.mode = 'receive'
      this.paths = this.list.map((e) => {
        const path = resolve(this.root, e.name)
        if (!path.startsWith(this.root + sep)) throw Error()
        return path
      })
      // Empty files and directories each consume one empty chunk on the wire.
      this.unrequested = this.list.reduce((n, e) => n + Math.max(1, Math.ceil(e.size / CHUNK)), 0)
      this.tick()
      this.requestChunk()
    } catch {
      this.cancel()
      this.error()
    }
  }
  // Overlap round trips, but keep input responsive and stay below the link's byte budget.
  private requestChunk() {
    if (this.pace || this.inFlight >= 4 || !this.unrequested || this.mode !== 'receive') return
    this.inFlight++
    this.unrequested--
    if (!this.send('file', { action: 'next', id: this.id })) {
      this.cancel(false)
      this.error()
      return
    }
    if (this.unrequested) {
      this.pace = setTimeout(() => {
        this.pace = undefined
        this.requestChunk()
      }, 5)
    }
  }
  receive({ action, id, payload, canQueue }: any) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw Error()
    try {
      if (action === 'offer') {
        if (this.mode) {
          this.send('file', { id, action: 'cancel' })
          return
        }
        this.id = id
        this.total = validate(payload)
        this.list = payload
        this.offerNumber++
        this.mode = 'offer'
        this.canQueue = canQueue === true
        this.tick()
        return
      }
      if (id !== this.id) return
      if (action === 'cancel') return this.cancel(false)
      if (this.mode === 'send' && action === 'queued' && this.canQueue) {
        this.canQueue = false
        return this.tick(true)
      }
      const e = this.list[this.index],
        path = this.paths[this.index]
      if (this.mode === 'send' && action === 'next') {
        if (!e) {
          this.emit('finish')
          this.cancel(false)
          return
        }
        const buf = Buffer.alloc(Math.min(CHUNK, e.size - this.offset))
        if (this.png) this.png.copy(buf, 0, this.offset, this.offset + buf.length)
        else if (!e.dir) {
          if (this.fd === undefined) {
            if (realpathSync(path) !== path || lstatSync(path).isSymbolicLink()) throw Error()
            this.fd = openSync(path, 'r')
          }
          const expected = this.versions[this.index]
          const before = fstatSync(this.fd, { bigint: true })
          if (
            !before.isFile() ||
            version(before) !== expected ||
            readSync(this.fd, buf, 0, buf.length, this.offset) !== buf.length ||
            version(fstatSync(this.fd, { bigint: true })) !== expected
          )
            throw Error()
        }
        this.advance(buf.length)
        this.emit('chunk', buf.toString('base64'))
        return
      }
      if (this.mode === 'receive' && action === 'chunk' && e) {
        if (!this.inFlight || typeof payload !== 'string' || payload.length > CHUNK * 1.4)
          throw Error()
        this.inFlight--
        const buf = Buffer.from(payload, 'base64')
        if (
          buf.length !== Math.min(CHUNK, e.size - this.offset) ||
          buf.toString('base64') !== payload
        )
          throw Error()
        if (e.dir) mkdirSync(path)
        else {
          this.fd ??= openSync(path, 'wx', 0o600)
          if (writeSync(this.fd, buf) !== buf.length) throw Error()
        }
        this.advance(buf.length)
        // Request the finish marker only after the last successful write.
        if (this.index === this.list.length) this.emit('next')
        else {
          this.tick()
          this.requestChunk()
        }
        return
      }
      if (this.mode === 'receive' && action === 'finish' && !e) {
        this.paths = this.paths.filter((_, i) => !this.list[i].name.includes('/'))
        this.mode = 'ready'
        const ready = this.onReady
        this.onReady = undefined
        this.tick()
        if (this.mode === 'ready') ready?.()
        return
      }
      throw Error()
    } catch {
      this.cancel()
      this.error()
    }
  }
  private advance(n: number) {
    this.done += n
    this.offset += n
    if (this.offset === this.list[this.index].size) {
      if (this.fd !== undefined) {
        closeSync(this.fd)
        this.fd = undefined
      }
      this.index++
      this.offset = 0
    }
  }
}

export type FileRow = NonNullable<ReturnType<Transfer['state']>> & {
  queued: boolean
  saved?: boolean
}

// One wire transfer per top-level item. Only local, never-reused numbers leave
// the main process for selection. A stale click cannot act on a reused peer ID.
export class FileQueue {
  private rows = new Map<number, Transfer>()
  private waiting = new Set<number>()
  private drops = new Set<number>()
  private saved = new Set<number>()
  private destination?: { folder: string; entries: number; bytes: number }
  saveFailed = () => {}
  get savingDrops() {
    return !!this.destination
  }
  saveDrops(folder?: string) {
    this.destination = folder ? { folder, entries: 0, bytes: 0 } : undefined
    for (const key of this.drops) this.waiting.delete(key)
    this.drops.clear()
    this.update()
  }
  private saveDrop(key: number, item: Transfer) {
    if (!this.destination || !this.drops.delete(key)) return
    let dir: string | undefined
    try {
      // Commit only a complete, validated root in a fresh directory. A failed
      // rename (including across volumes) leaves the staged copy available.
      dir = mkdtempSync(join(this.destination.folder, 'Span drop-'))
      const path = join(dir, basename(item.paths[0]))
      renameSync(item.paths[0], path)
      item.paths = [path]
      this.saved.add(key)
    } catch {
      if (dir) {
        try {
          rmdirSync(dir)
        } catch {}
      }
      this.saveDrops()
      this.saveFailed()
    }
  }
  private sequence = 0
  private copy?: { keys: number[]; ticket: number }
  private send: Transfer['send']
  update = () => {}
  error = () => {}
  clipboard = (_paths: string[], _ticket?: number) => {}
  mark = (_ticket: number) => {}
  constructor(send: Transfer['send']) {
    this.send = send
  }
  state(): FileRow[] {
    return Array.from(this.rows, ([offerNumber, item]) => ({
      ...item.state()!,
      offerNumber,
      queued: this.waiting.has(offerNumber),
      saved: this.saved.has(offerNumber),
    }))
  }
  private fits(list: Entry[], outgoing: boolean) {
    let entries = list.length,
      bytes = validate(list)
    for (const item of this.rows.values()) {
      if ((item.mode === 'send') !== outgoing) continue
      entries += item.list.length
      bytes += item.total
    }
    return entries <= 256 && bytes <= LIMIT
  }
  private track(item: Transfer) {
    const key = ++this.sequence
    this.rows.set(key, item)
    item.error = () => this.error()
    item.update = () => {
      if (!item.mode) {
        this.rows.delete(key)
        this.waiting.delete(key)
        this.drops.delete(key)
        this.saved.delete(key)
        if (this.copy?.keys.includes(key)) this.copy = undefined
      }
      if (item.mode === 'ready') this.saveDrop(key, item)
      if (!item.mode || item.mode === 'ready') this.pump()
      this.update()
    }
    this.update()
    return key
  }
  offer(paths: string[], edge = false) {
    if (!paths.length || paths.length > 256) return this.error()
    // Validate the entire batch before advertising any of it. Keep separate
    // manifests so equal basenames from different directories remain distinct.
    const batch: Transfer[] = []
    let count = 0,
      bytes = 0
    for (const row of this.rows.values())
      if (row.mode === 'send') {
        count += row.list.length
        bytes += row.total
      }
    try {
      for (const path of paths) {
        const item = new Transfer(this.send)
        item.prepare([path])
        count += item.list.length
        bytes += item.total
        if (count > 256 || bytes > LIMIT) throw Error()
        batch.push(item)
      }
    } catch {
      return this.error()
    }
    for (const item of batch) {
      this.track(item)
      if (!item.publish(edge)) break
    }
  }
  offerPng(bytes: Uint8Array, edge = false) {
    if (
      !(bytes instanceof Uint8Array) ||
      bytes.length > 3900000 ||
      !this.fits([{ name: 'Span image.png', size: bytes.length, dir: false }], true)
    )
      return this.error()
    const item = new Transfer(this.send)
    item.error = () => this.error()
    item.offerPng(bytes, edge)
    if (item.mode) this.track(item)
  }
  receive(data: any) {
    if (!data || typeof data.id !== 'string' || !/^[0-9a-f-]{36}$/.test(data.id)) throw Error()
    const existing = [...this.rows.values()].find((t) => t.id === data.id)
    if (data.action !== 'offer') {
      if (existing && existing.mode !== 'ready') {
        if (data.action === 'cancel' && existing.mode === 'send' && data.reason === 'full')
          this.error()
        existing.receive(data)
      }
      return false
    }
    if (existing) return false
    try {
      if (!this.fits(data.payload, false)) throw Error()
    } catch {
      this.send('file', { id: data.id, action: 'cancel', reason: 'full' })
      this.error()
      return false
    }
    const item = new Transfer(this.send)
    // Never retain arbitrary extra peer fields in memory.
    item.receive({
      ...data,
      payload: data.payload.map(({ name, size, dir }: Entry) => ({ name, size, dir })),
    })
    const key = this.track(item)
    const dest = this.destination
    if (
      dest &&
      data.edge === true &&
      item.mode === 'offer' &&
      item.list.filter((entry) => !entry.name.includes('/')).length === 1 &&
      dest.entries + item.list.length <= 256 &&
      dest.bytes + item.total <= LIMIT
    ) {
      dest.entries += item.list.length
      dest.bytes += item.total
      this.drops.add(key)
      this.accept([key])
      return false
    }
    return true
  }
  private selection(keys: unknown) {
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      keys.length > 256 ||
      new Set(keys).size !== keys.length
    )
      return
    const items: Transfer[] = []
    for (const key of keys) {
      const item = this.rows.get(key)
      if (!item) return
      items.push(item)
    }
    return items
  }
  paths(keys: unknown) {
    const items = this.selection(keys)
    if (items?.every((item) => item.mode === 'ready')) return items.flatMap((item) => item.paths)
  }
  accept(keys: number[], copy = false) {
    const items = this.selection(keys)
    if (!items || items.some((item) => item.mode === 'send')) return
    if (copy) {
      // A later explicit clipboard action supersedes any pending copy.
      this.copy = undefined
      const paths = this.paths(keys)
      if (paths) return this.clipboard(paths)
      const ticket = ++this.sequence
      this.copy = { keys: [...keys], ticket }
      this.mark(ticket)
    }
    items.forEach((item, i) => {
      if (item.mode === 'offer') this.waiting.add(keys[i])
    })
    this.pump()
    for (const key of this.waiting) this.rows.get(key)?.queue()
    this.update()
  }
  // Serialize receives so the four-chunk window and disk writes stay bounded.
  private pump() {
    if (this.copy) {
      const paths = this.paths(this.copy.keys)
      if (paths) {
        const { ticket } = this.copy
        this.copy = undefined
        this.clipboard(paths, ticket)
      }
    }
    if (!this.waiting.size || [...this.rows.values()].some((t) => t.mode === 'receive')) return
    const key = this.waiting.values().next().value!
    this.waiting.delete(key)
    this.rows.get(key)?.accept()
  }
  cancel(keys: number[]) {
    const items = this.selection(keys)
    if (!items) return
    for (const key of keys) this.waiting.delete(key)
    for (const item of items) item.cancel(item.mode !== 'ready')
  }
  reset() {
    this.saveDrops()
    this.waiting.clear()
    this.copy = undefined
    for (const item of this.rows.values()) item.cancel(false)
  }
}
