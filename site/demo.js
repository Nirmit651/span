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

// Each illustration shares one clock with its progress indicator.
const tour = document.querySelector('#tour')
const scenes = [...tour.querySelectorAll('.scene')]
const controls = tour.querySelector('.tour-controls')
const playback = document.querySelector('#playback')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const names = [...document.querySelectorAll('.rows h3')]
const duration = 5600
let index = 0
let visible = false
let paused = false
let automatic = true
let finished = false
let motion = []

const rows = names.map((heading, i) => {
  const name = heading.textContent
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('aria-controls', 'tour')
  button.textContent = name
  button.insertAdjacentHTML(
    'beforeend',
    '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m10 8 6 4-6 4z" fill="currentColor" stroke-width="1"/></svg>',
  )
  heading.replaceChildren(button)
  const segment = document.createElement('button')
  segment.className = 'segment'
  segment.setAttribute('aria-label', 'Show ' + name + ' demo')
  segment.innerHTML = '<i><b></b></i>'
  controls.append(segment)
  button.onclick = segment.onclick = () => {
    automatic = false
    select(i)
    const r = tour.getBoundingClientRect()
    if (r.top < 0 || r.bottom > innerHeight) tour.scrollIntoView({ block: 'center' })
  }
  return { button, segment, fill: segment.querySelector('b') }
})

function animate(element, frames, options = {}) {
  // Hold the first and last poses outside the motion interval.
  if (frames[0].offset > 0) frames.unshift({ ...frames[0], offset: 0 })
  if (frames.at(-1).offset < 1) frames.push({ ...frames.at(-1), offset: 1 })
  const a = element.animate(frames, { duration, fill: 'both', ...options })
  a.pause()
  motion.push(a)
  return a
}
function illustrate(scene) {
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
    at('kbd', [
      { opacity: 0, offset: 0.79 },
      { opacity: 1, offset: 0.84 },
      { opacity: 1, offset: 0.95 },
      { opacity: 0 },
    ])
  } else if (scene.id === 'clipboard') {
    at('.selection', [
      { backgroundColor: 'transparent', offset: 0.09 },
      { backgroundColor: '#a3ecdb', offset: 0.21 },
    ])
    at('.paste', [
      { opacity: 0, offset: 0.65 },
      { opacity: 1, offset: 0.69 },
    ])
    for (const [i, key] of [...scene.querySelectorAll('kbd')].entries()) {
      animate(
        key,
        [
          { opacity: 0, transform: 'translateY(20%)' },
          { opacity: 1, transform: 'none', offset: 0.15 },
          { opacity: 1, offset: 0.82 },
          { opacity: 0 },
        ],
        { delay: duration * (0.2 + i * 0.38), duration: duration * 0.31 },
      )
    }
  } else {
    for (const [i, badge] of [...scene.querySelectorAll('.pair span')].entries()) {
      const t = 0.28 + i * 0.23
      animate(badge, [
        { transform: 'scale(1)', offset: t },
        { transform: 'scale(.9)', offset: t + 0.03 },
        { transform: 'scale(1)', backgroundColor: '#00564b', offset: t + 0.06 },
      ])
    }
    at('.secure', [
      { opacity: 0, transform: 'scale(.5)', offset: 0.6 },
      { opacity: 1, transform: 'scale(1.1)', offset: 0.68 },
      { opacity: 1, transform: 'scale(1)', offset: 0.72 },
    ])
  }
}

function syncTour() {
  playback.hidden = reduced.matches
  playback.setAttribute(
    'aria-label',
    finished ? 'Replay demos' : paused ? 'Play demos' : 'Pause demos',
  )
  playback
    .querySelector('path')
    .setAttribute(
      'd',
      finished ? 'M4 11a8 8 0 1 1 2 6M4 5v6h6' : paused ? 'M7 4l12 8-12 8z' : 'M9 6v12M15 6v12',
    )
  for (const a of motion) {
    if (finished || a.playState === 'finished') continue
    if (!visible || paused || document.hidden) a.pause()
    else a.play()
  }
}

function select(i) {
  for (const a of motion) {
    a.onfinish = null
    a.cancel()
  }
  motion = []
  index = i
  paused = false
  finished = reduced.matches
  controls.dataset.feature = names[i].textContent
  for (const [n, row] of rows.entries()) {
    scenes[n].hidden = n !== i
    row.button.setAttribute('aria-pressed', String(n === i))
    row.segment.setAttribute('aria-pressed', String(n === i))
    row.fill.style.transform = 'scaleX(' + (n < i && automatic ? 1 : 0) + ')'
  }
  illustrate(scenes[i])
  const clock = animate(rows[i].fill, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }])
  if (reduced.matches) {
    for (const a of motion) a.finish()
  } else
    clock.onfinish = () => {
      if (automatic && index + 1 < scenes.length) select(index + 1)
      else {
        finished = true
        syncTour()
      }
    }
  syncTour()
}
playback.onclick = () => {
  if (finished) {
    automatic = true
    select(0)
  } else {
    paused = !paused
    syncTour()
  }
}
tour.hidden = false
select(0)
reduced.addEventListener('change', () => select(index))
document.addEventListener('visibilitychange', syncTour)
new IntersectionObserver(
  ([entry]) => {
    visible = entry.intersectionRatio >= 0.55
    syncTour()
  },
  { threshold: 0.55 },
).observe(tour)
