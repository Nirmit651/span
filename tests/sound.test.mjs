import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { viewerSound } from '../ui/sound.ts'

// Only simulated devices. No speaker access, microphone or native desktop events.
async function viewer(t) {
  const sound = { hidden: true, blur() {} }
  const speaker = {
    hidden: true,
    blur() {},
    replaceChildren(...options) {
      this.options = options
    },
  }
  const track = new EventTarget()
  const devices = Object.assign(new EventTarget(), {
    outputs: [
      { kind: 'audioinput', deviceId: 'input' },
      { kind: 'audiooutput', deviceId: 'default' },
      { kind: 'audiooutput', deviceId: 'headphones', label: 'Headphones' },
    ],
    async enumerateDevices() {
      return this.outputs
    },
    change() {
      this.dispatchEvent(new Event('devicechange'))
    },
  })
  const video = {
    muted: false,
    sinkId: '',
    async play() {},
    async setSinkId(value) {
      this.sinkId = value
    },
  }
  const notices = []
  const globals = {
    document: { querySelector: (id) => (id === '#sound' ? sound : speaker) },
    navigator: { mediaDevices: devices },
    Option: class {
      constructor(label, value) {
        this.label = label
        this.value = value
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
  const attach = viewerSound(video, (s) => notices.push(s))
  attach(track)
  await settle()
  return { video, sound, speaker, devices, track, notices, attach }
}

test('pausing app sound hides controls and preserves viewer mute on restart', async (t) => {
  const { video, sound, speaker, track, notices, attach } = await viewer(t)
  sound.onclick()
  attach()
  assert.equal(sound.hidden, true)
  assert.equal(speaker.hidden, true)
  attach(track)
  await settle()
  assert.equal(sound.hidden, false)
  assert.equal(speaker.hidden, false)
  assert.equal(video.muted, true)
  assert.equal(sound.textContent, 'Unmute')
  assert.deepEqual(notices, [])
})

test('speaker picker excludes inputs and mutes before falling back on unplug', async (t) => {
  const { video, sound, speaker, devices, notices } = await viewer(t)
  assert.deepEqual(
    speaker.options.map((d) => d.value),
    ['', 'headphones'],
  )
  speaker.value = 'headphones'
  await speaker.onchange()
  assert.equal(video.sinkId, 'headphones')
  const changes = []
  video.setSinkId = async (id) => {
    changes.push([id, video.muted])
    video.sinkId = id
  }
  devices.outputs = []
  devices.change()
  await settle()
  assert.deepEqual(changes, [['', true]])
  assert.equal(sound.textContent, 'Unmute')
  assert.match(notices.at(-1), /disconnected/)
  sound.onclick()
  assert.equal(video.muted, false)
})

test('device removal during an output change is rechecked after the switch', async (t) => {
  const { speaker, video, devices, notices } = await viewer(t)
  const pending = Promise.withResolvers()
  video.setSinkId = async (id) => {
    if (id) await pending.promise
    video.sinkId = id
  }
  speaker.value = 'headphones'
  const switching = speaker.onchange()
  devices.outputs = []
  devices.change()
  pending.resolve()
  await switching
  await settle()
  assert.equal(video.muted, true)
  assert.equal(video.sinkId, '')
  assert.match(notices.at(-1), /disconnected/)
})

test('a pending output switch is rechecked after app sound stops and restarts', async (t) => {
  const { speaker, video, devices, notices, attach, track } = await viewer(t)
  const pending = Promise.withResolvers()
  video.setSinkId = async (id) => {
    if (id) await pending.promise
    video.sinkId = id
  }
  speaker.value = 'headphones'
  const switching = speaker.onchange()
  attach()
  devices.outputs = []
  attach(track)
  pending.resolve()
  await switching
  await settle()
  assert.equal(video.muted, true)
  assert.equal(video.sinkId, '')
  assert.match(notices.at(-1), /disconnected/)
})

test('a rejected output choice leaves the previous output selected and track end wins over late callbacks', async (t) => {
  const { speaker, sound, video, track, notices } = await viewer(t)
  video.setSinkId = async () => {
    throw Error()
  }
  speaker.value = 'headphones'
  await speaker.onchange()
  assert.equal(speaker.value, '')
  assert.match(notices.at(-1), /unavailable/)
  const pending = Promise.withResolvers()
  video.setSinkId = () => pending.promise
  const switching = speaker.onchange()
  track.dispatchEvent(new Event('ended'))
  pending.resolve()
  await switching
  assert.equal(speaker.hidden, true)
  assert.equal(sound.hidden, true)
  assert.match(notices.at(-1), /Audio ended/)
})

test('each viewer routes its own audio to the requested output and mutes the element', async (t) => {
  const { speaker, video, track, sound } = await viewer(t)
  const contexts = []
  class Context {
    state = 'running'
    gain = { gain: { value: 0 }, connect() {}, disconnect() {} }
    constructor() {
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
  for (const [key, value] of Object.entries({
    AudioContext: Context,
    MediaStream: class {
      constructor(tracks) {
        this.tracks = tracks
      }
    },
  })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => (prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key]))
  }
  video.volume = 0.2
  speaker.value = 'headphones'
  await speaker.onchange()
  await settle()
  assert.equal(contexts[0].sinkId, 'headphones')
  assert.equal(video.muted, true)
  assert.equal(contexts[0].gain.gain.value, 0.2)
  sound.onclick()
  assert.equal(contexts[0].gain.gain.value, 0)
  speaker.value = ''
  await speaker.onchange()
  assert.equal(contexts[0].state, 'closed')
  assert.equal(video.muted, true)
  sound.onclick()
  assert.equal(video.muted, false)
})
