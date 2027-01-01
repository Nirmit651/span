import test from 'node:test'
import assert from 'node:assert/strict'
import { viewerSound } from '../ui/sound.ts'

// All devices and output contexts here are simulated.
function viewer(t, picker = true) {
  const sound = { hidden: true, blur() {} }
  const speaker = { hidden: true, value: '', options: [{}, { hidden: true }, {}], blur() {} }
  const settings = { hidden: true, blur() {} }
  const track = new EventTarget()
  const chosen = { kind: 'audiooutput', deviceId: 'headphones', label: 'Headphones' }
  const calls = []
  const contexts = []
  const devices = {
    enumerateDevices() {
      calls.push('all devices')
      throw Error()
    },
    getUserMedia() {
      calls.push('input')
      throw Error()
    },
    addEventListener() {
      calls.push('device watcher')
      throw Error()
    },
    selectAudioOutput: picker
      ? async () => {
          calls.push('output')
          return chosen
        }
      : undefined,
  }
  class Context extends EventTarget {
    state = 'running'
    gain = { gain: { value: 0 }, connect() {}, disconnect() {} }
    constructor() {
      super()
      contexts.push(this)
    }
    async setSinkId(id) {
      this.sinkId = id
    }
    async resume() {}
    async close() {
      this.state = 'closed'
    }
    createGain() {
      return this.gain
    }
    createMediaStreamSource(stream) {
      assert.deepEqual(stream.tracks, [track])
      return { connect() {} }
    }
  }
  const video = { muted: false, volume: 0.2, async play() {} }
  const notices = []
  const globals = {
    document: {
      querySelector: (id) =>
        ({ '#sound': sound, '#speaker': speaker, '#outputSettings': settings })[id],
    },
    navigator: { mediaDevices: devices },
    MediaDevices: { prototype: devices },
    AudioContext: Context,
    MediaStream: class {
      constructor(tracks) {
        this.tracks = tracks
      }
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior)
      else delete globalThis[name]
    })
  }
  const attach = viewerSound(
    video,
    (s) => notices.push(s),
    () => calls.push('settings'),
  )
  attach(track)
  function choose() {
    speaker.value = 'choose'
    return speaker.onchange()
  }
  return {
    video,
    sound,
    speaker,
    settings,
    devices,
    chosen,
    track,
    notices,
    attach,
    choose,
    calls,
    contexts,
    Context,
  }
}

test('ordinary playback, mute, restart and track end never query or watch media devices', (t) => {
  const { video, sound, speaker, settings, track, calls, attach } = viewer(t)
  sound.onclick()
  attach()
  assert.ok(sound.hidden && speaker.hidden && settings.hidden)
  attach(track)
  assert.equal(sound.hidden, false)
  assert.equal(speaker.hidden, false)
  assert.equal(settings.hidden, true)
  assert.equal(video.muted, true)
  assert.equal(sound.textContent, 'Unmute')
  sound.onclick()
  track.dispatchEvent(new Event('ended'))
  assert.ok(sound.hidden && speaker.hidden && settings.hidden)
  assert.deepEqual(calls, [])
})

test('tab playback uses one output and follows mute, speaker changes and return', async (t) => {
  const { video, sound, attach, track, choose, speaker, contexts } = viewer(t)
  const direct = { gain: { value: 0 } }
  attach()
  attach(track, direct)
  assert.equal(video.muted, true)
  assert.equal(direct.gain.value, video.volume)
  sound.onclick()
  assert.equal(direct.gain.value, 0)
  sound.onclick()
  await choose()
  assert.equal(direct.gain.value, 0)
  assert.equal(contexts[0].gain.gain.value, video.volume)
  speaker.value = ''
  await speaker.onchange()
  assert.equal(direct.gain.value, video.volume)
  assert.equal(video.muted, true)
  attach()
  assert.equal(direct.gain.value, 0)
  assert.equal(video.muted, false)
})

test('without an output-only picker, only a local click can open sound settings', async (t) => {
  const { speaker, settings, calls, choose, attach } = viewer(t, false)
  assert.ok(speaker.hidden && !settings.hidden)
  await choose()
  assert.deepEqual(calls, [])
  settings.onclick()
  attach()
  settings.onclick()
  assert.deepEqual(calls, ['settings'])
})

test('each viewer routes only the selected output and preserves mute on return to default', async (t) => {
  const { video, speaker, sound, choose, calls, contexts } = viewer(t)
  assert.deepEqual(calls, [])
  await choose()
  assert.deepEqual(calls, ['output'])
  assert.equal(contexts[0].sinkId, 'headphones')
  assert.equal(video.muted, true)
  assert.equal(contexts[0].gain.gain.value, 0.2)
  assert.equal(speaker.options[1].text, 'Headphones')
  sound.onclick()
  assert.equal(contexts[0].gain.gain.value, 0)
  speaker.value = ''
  await speaker.onchange()
  assert.equal(contexts[0].state, 'closed')
  assert.equal(video.muted, true)
  sound.onclick()
  assert.equal(video.muted, false)
})

test('output loss mutes before falling back without a device list or change listener', async (t) => {
  const { video, speaker, sound, choose, contexts, notices, calls } = viewer(t)
  await choose()
  contexts[0].sinkId = ''
  contexts[0].dispatchEvent(new Event('sinkchange'))
  assert.equal(contexts[0].state, 'closed')
  assert.equal(speaker.value, '')
  assert.equal(video.muted, true)
  assert.equal(sound.textContent, 'Unmute')
  assert.match(notices.at(-1), /disconnected/)
  assert.deepEqual(calls, ['output'])
  sound.onclick()
  assert.equal(video.muted, false)
})

test('a cancelled, invalid or lost replacement leaves the original route intact', async (t) => {
  const { speaker, choose, chosen, contexts, devices, notices, Context } = viewer(t)
  await choose()
  devices.selectAudioOutput = async () => {
    throw new DOMException('Cancelled', 'NotAllowedError')
  }
  await choose()
  assert.equal(notices.length, 1)
  devices.selectAudioOutput = async () => ({ ...chosen, kind: 'audioinput' })
  await choose()
  assert.equal(contexts.length, 1)
  assert.match(notices.at(-1), /unavailable/)
  devices.selectAudioOutput = async () => chosen
  Context.prototype.resume = async function () {
    this.sinkId = ''
  }
  await choose()
  assert.equal(contexts[1].state, 'closed')
  assert.equal(speaker.value, 'current')
  assert.equal(contexts[0].state, 'running')
  contexts[0].dispatchEvent(new Event('error'))
  assert.equal(contexts[0].state, 'closed')
})

test('a pending output switch cannot replace a restarted track', async (t) => {
  const { choose, attach, track, contexts, Context, speaker, video } = viewer(t)
  const pending = Promise.withResolvers()
  Context.prototype.resume = () => pending.promise
  const switching = choose()
  await new Promise((resolve) => setImmediate(resolve))
  attach()
  attach(track)
  pending.resolve()
  await switching
  assert.equal(contexts[0].state, 'closed')
  assert.equal(speaker.disabled, false)
  assert.equal(speaker.value, '')
  assert.equal(video.muted, false)
})

test('track end wins over a late picker callback and a selected headset never falls through', async (t) => {
  const { devices, choose, track, chosen, contexts, speaker, sound, video, notices } = viewer(t)
  await choose()
  const pending = Promise.withResolvers()
  devices.selectAudioOutput = () => pending.promise
  const switching = choose()
  track.dispatchEvent(new Event('ended'))
  pending.resolve(chosen)
  await switching
  assert.equal(contexts.length, 1)
  assert.equal(contexts[0].state, 'closed')
  assert.equal(video.muted, true)
  assert.ok(speaker.hidden && sound.hidden)
  assert.match(notices.at(-1), /Audio ended/)
})
