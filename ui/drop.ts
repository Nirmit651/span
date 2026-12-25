export {}
const message = document.querySelector('strong')!
window.span.listen((op, peer) => {
  if (op !== 'peer') return
  document.querySelector('span')!.textContent = peer ? 'To Mac' : 'To Windows PC'
  message.textContent = 'Drop to offer files'
})
window.ondragover = (e) => {
  e.preventDefault()
  if (!e.dataTransfer) return
  const files = e.dataTransfer.types.includes('Files')
  e.dataTransfer.dropEffect = files ? 'copy' : 'none'
  message.textContent = files ? 'Release to offer' : 'Files only'
}
window.ondrop = (e) => {
  e.preventDefault()
  const files = Array.from(e.dataTransfer?.files ?? [])
  if (files.length) window.span.drop(files)
}
