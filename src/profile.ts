import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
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
  return {
    async load() {
      if (!existsSync(path)) return
      // A replaced Mac build can prompt for Keychain approval at launch.
      const result = await bounded(
        storage.decryptStringAsync(readFileSync(path)),
        timeout ?? (process.platform === 'darwin' ? 120000 : 20000),
      )
      return JSON.parse(result.result)
    },
    async save(data: string) {
      const current = ++revision
      const encrypted = await bounded(storage.encryptStringAsync(data), timeout ?? 20000)
      // A slower write must never restore an old pairing after Forget.
      if (current !== revision) return
      writeFileSync(path + '.new', encrypted, { mode: 0o600 })
      renameSync(path + '.new', path)
    },
    forget() {
      revision++
      if (existsSync(path)) unlinkSync(path)
    },
  }
}
