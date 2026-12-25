const stage = document.querySelector('#demo')
const photo = document.querySelector('#photo')
const play = document.querySelector('#try')
const result = document.querySelector('#result')
let side = 'center'
let drag
photo.disabled = false
play.hidden = false
document.querySelector('.scribble').hidden = false

function place(next) {
  side = next
  const right = side === 'Windows'
  stage.classList.remove('moving')
  stage.classList.toggle('used', side !== 'center')
  stage.style.setProperty('--x', side === 'center' ? '43%' : right ? '71.5%' : '24%')
  stage.style.setProperty('--y', side === 'center' ? '39%' : right ? '36%' : '53%')
  photo.setAttribute('aria-label', right ? 'Move photo to Mac' : 'Move photo to Windows')
  result.textContent = side === 'center' ? 'Demo reset' : 'Photo window on ' + side
  drag = undefined
}
function swap() {
  place(side === 'Windows' ? 'Mac' : 'Windows')
}
play.onclick = () => {
  if (stage.getBoundingClientRect().bottom > innerHeight) stage.scrollIntoView({ block: 'center' })
  swap()
}
photo.onclick = (e) => {
  if (e.detail === 0) swap()
}
photo.onkeydown = (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Escape') {
    e.preventDefault()
    place(e.key === 'Escape' ? 'center' : e.key === 'ArrowLeft' ? 'Mac' : 'Windows')
  }
}
photo.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return
  const box = photo.getBoundingClientRect()
  drag = { id: e.pointerId, x: e.clientX, offset: e.clientX - box.left - box.width / 2 }
  photo.setPointerCapture(e.pointerId)
}
function position(e) {
  const area = stage.getBoundingClientRect()
  return Math.min(0.8, Math.max(0.2, (e.clientX - area.left - drag.offset) / area.width))
}
photo.onpointermove = (e) => {
  if (e.pointerId !== drag?.id || Math.abs(e.clientX - drag.x) < 4) return
  const x = position(e)
  stage.classList.add('moving')
  stage.style.setProperty('--x', x * 100 + '%')
  stage.style.setProperty('--y', 53 - (17 * (x - 0.2)) / 0.6 + '%')
}
photo.onpointerup = (e) => {
  if (e.pointerId !== drag?.id) return
  if (Math.abs(e.clientX - drag.x) < 4) swap()
  else place(position(e) < 0.46 ? 'Mac' : 'Windows')
}
photo.onpointercancel = photo.onlostpointercapture = (e) => {
  if (e.pointerId === drag?.id) place(side)
}
