import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type { SafeStorage } from 'electron'

// Never start a second identity over an inaccessible saved identity.
async function bounded<T>(operation: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error('Secure storage unavailable')), ms)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function profile(
  path: string,
  storage: Pick<SafeStorage, 'encryptStringAsync' | 'decryptStringAsync'>,
  timeout?: number,
) {
  let revision = 0
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  let saved: string | undefined
  return {
    async load(retry?: () => Promise<boolean>) {
      if (!existsSync(path)) return
      const bytes = readFileSync(path)
      const decrypt = () =>
        bounded(
          storage.decryptStringAsync(bytes),
          timeout ?? (process.platform === 'darwin' ? 120000 : 20000),
        )
      // Retry only after the user approves. Never create a fresh pairing over locked data.
      const result = await decrypt().catch(async (error) => {
        if (await retry?.()) return decrypt()
        throw error
      })
      saved = result.shouldReEncrypt ? undefined : digest(result.result)
      return JSON.parse(result.result)
    },
    async save(data: string) {
      const current = ++revision
      // A trusted reconnect repeats the same pin. Avoid accessing the OS key store again.
      const next = digest(data)
      if (next === saved && existsSync(path)) return
      const encrypted = await bounded(storage.encryptStringAsync(data), timeout ?? 20000)
      // A slower write must never restore an old pairing after Forget.
      if (current !== revision) return
      writeFileSync(path + '.new', encrypted, { mode: 0o600 })
      renameSync(path + '.new', path)
      saved = next
    },
    forget() {
      revision++
      saved = undefined
      if (existsSync(path)) unlinkSync(path)
    },
  }
}
