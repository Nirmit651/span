import { embeddedPng } from './image.ts'
const message = document.querySelector('strong')!
let generation = 0
window.span.listen((op, peer) => {
  if (op !== 'peer' && op !== 'windowHint') return
  generation++
  document.querySelector('span')!.textContent = peer ? 'To Mac' : 'To Windows PC'
  message.textContent = op === 'windowHint' ? 'Release to share' : 'Drop to offer files'
})
window.ondragover = (e) => {
  e.preventDefault()
  if (!e.dataTransfer) return
  const files = e.dataTransfer.types.includes('Files')
  e.dataTransfer.dropEffect = files ? 'copy' : 'none'
  message.textContent = files ? 'Release to offer' : 'Files only'
}
window.ondrop = async (e) => {
  e.preventDefault()
  const files = Array.from(e.dataTransfer?.files ?? [])
  if (files.length === 1 && !window.span.pathsAvailable(files[0])) {
    const current = generation
    const png = await embeddedPng(files[0])
    if (current === generation) window.span.dropPng(png)
    return
  }
  if (files.length) window.span.drop(files)
}
