// Read only embedded PNGs. Never fetch URLs supplied by a drag source.
export async function embeddedPng(file: File) {
  if (file.type !== 'image/png' || !file.size || file.size > 3900000) return
  try {
    return new Uint8Array(await file.arrayBuffer())
  } catch {
    return
  }
}
