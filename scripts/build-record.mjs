import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Span.exe can be identical across revisions with different JS or helpers.
export async function describeBuild(bundle, platform, version, electron, files) {
  const hashes = {}
  for (const name of files) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(bundle, name))) hash.update(chunk)
    hashes[name] = hash.digest('hex')
  }
  const record =
    JSON.stringify({ platform, arch: process.arch, version, electron, sha256: hashes }, null, 2) +
    '\n'
  const id = createHash('sha256').update(record).digest('hex')
  return { id, record }
}

export async function recordBuild(bundle, output, platform, version, electron, files) {
  const { id, record } = await describeBuild(bundle, platform, version, electron, files)
  mkdirSync(output, { recursive: true })
  const path = join(output, id + '.json')
  writeFileSync(path, record)
  return path
}
