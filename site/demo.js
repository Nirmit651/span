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

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const duration = 4400

function illustrate(scene) {
  const motion = []
  function animate(element, frames, options = {}) {
    // Hold the first and last poses outside the motion interval.
    if (frames[0].offset > 0) frames.unshift({ ...frames[0], offset: 0 })
    if (frames.at(-1).offset < 1) frames.push({ ...frames.at(-1), offset: 1 })
    const a = element.animate(frames, { duration, fill: 'both', ...options })
    a.pause()
    motion.push(a)
  }
  const at = (selector, frames, options) => animate(scene.querySelector(selector), frames, options)
  if (scene.id === 'windows') {
    at('.player', [
      { transform: 'translateX(0)', offset: 0.14, easing: 'ease-in-out' },
      { transform: 'translateX(132.05%)', offset: 0.56 },
    ])
    at('.player img', [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }])
    at('.playback i span', [{ width: '12%' }, { width: '86%' }])
    at('.tip', [
      { left: '12%', top: '57%', easing: 'ease-out' },
      { left: '31%', top: '30%', offset: 0.14, easing: 'ease-in-out' },
      { left: '82.5%', top: '30%', offset: 0.56, easing: 'ease-out' },
      { left: '89%', top: '66%', offset: 0.73, opacity: 1 },
      { left: '89%', top: '66%', offset: 0.9, opacity: 0 },
    ])
  } else if (scene.id === 'mouse') {
    at('.tip', [
      { left: '81%', top: '42%', easing: 'ease-in-out' },
      { left: '52%', top: '62%', offset: 0.2 },
      { left: '47%', top: '62%', offset: 0.24, easing: 'ease-out' },
      { left: '8%', top: '57%', offset: 0.4, transform: 'scale(1)' },
      { left: '8%', top: '57%', offset: 0.43, transform: 'scale(.75)' },
      { left: '10%', top: '68%', offset: 0.48, transform: 'scale(1)' },
      { left: '10%', top: '68%', offset: 0.82 },
      { left: '81%', top: '42%', offset: 0.86 },
    ])
    at('.typing', [{ width: '0ch' }, { width: '10ch' }], {
      delay: duration * 0.47,
      duration: duration * 0.3,
      easing: 'steps(10,end)',
    })
    const press = [
      { backgroundColor: '#fff', color: '#112420' },
      { backgroundColor: '#007c6d', color: '#fff', offset: 0.25 },
      { backgroundColor: '#007c6d', color: '#fff', offset: 0.78 },
      { backgroundColor: '#fff', color: '#112420' },
    ]
    const keys = scene.querySelectorAll('.keys i')
    for (const [i, key] of [9, 2, 2, 4, 18, 11, 4, 18, 0, 1].entries()) {
      animate(keys[key], press, {
        delay: duration * (0.47 + i * 0.03),
        duration: duration * 0.028,
        fill: 'none',
      })
    }
    at('kbd', press, { delay: duration * 0.8, duration: duration * 0.18, fill: 'none' })
  } else if (scene.id === 'clipboard') {
    at('.selection', [
      { backgroundColor: 'transparent', offset: 0.09 },
      { backgroundColor: '#a3ecdb', offset: 0.21 },
    ])
    at('.paste', [
      { opacity: 0, offset: 0.65 },
      { opacity: 1, offset: 0.69 },
    ])
    at('.transfer', [
      { opacity: 0.25, transform: 'translateX(-30%)', offset: 0.31 },
      { opacity: 1, transform: 'translateX(30%)', offset: 0.56 },
      { opacity: 1, transform: 'none', offset: 0.67 },
    ])
    for (const [i, key] of [...scene.querySelectorAll('kbd')].entries()) {
      animate(
        key,
        [
          { transform: 'none', backgroundColor: '#eff4f3', color: '#112420' },
          { transform: 'translateY(8%)', backgroundColor: '#007c6d', color: '#fff', offset: 0.2 },
          { transform: 'translateY(8%)', backgroundColor: '#007c6d', color: '#fff', offset: 0.8 },
          { transform: 'none', backgroundColor: '#eff4f3', color: '#112420' },
        ],
        { delay: duration * (0.19 + i * 0.4), duration: duration * 0.22 },
      )
    }
  } else {
    for (const [i, badge] of [...scene.querySelectorAll('.pair span')].entries()) {
      const t = 0.28 + i * 0.23
      animate(badge, [
        { transform: 'scale(1)', backgroundColor: '#edf4f2', color: '#164b43', offset: t },
        { transform: 'scale(.9)', offset: t + 0.03 },
        { transform: 'scale(1)', backgroundColor: '#007c6d', color: '#fff', offset: t + 0.06 },
      ])
    }
    at('.secure', [
      { opacity: 0, transform: 'scale(.5)', offset: 0.6 },
      { opacity: 1, transform: 'scale(1.1)', offset: 0.68 },
      { opacity: 1, transform: 'scale(1)', offset: 0.72 },
    ])
  }

  // A feature plays once per visit. Crossing the threshold again while reading
  // the same feature shouldn't restart the illustration.
  let visible = false
  function sync() {
    for (const a of motion) {
      if (a.playState === 'finished') continue
      if (reduced.matches) a.finish()
      else if (!visible || document.hidden) a.pause()
      else a.play()
    }
  }
  function reset() {
    for (const a of motion) a.currentTime = 0
    sync()
  }
  new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= 0.9) {
          visible = true
          sync()
        } else if (!entry.isIntersecting) {
          visible = false
          reset()
        }
      }
    },
    { threshold: [0, 0.9] },
  ).observe(scene.querySelector('.scene'))
  reduced.addEventListener('change', reset)
  document.addEventListener('visibilitychange', sync)
  sync()
}
document.querySelectorAll('#features article').forEach(illustrate)
