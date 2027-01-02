import { TAB_DELAY_MS, TAB_PACKET_LIMIT } from '../src/playout.ts'
import { appTrack } from './app-audio.ts'

// One channel per shared window. Each sound selection has its own version, so
// packets in flight on a previous selection cannot play after Return sound.
const label = 'span-tab-pcm-v1'
const headerSize = 8
const packetSize = headerSize + 3840

export function tabSender(pc: RTCPeerConnection, failed: (version: number) => void) {
  const channel = pc.createDataChannel(label, { ordered: true, maxPacketLifeTime: TAB_DELAY_MS })
  const packet = new Uint8Array(packetSize)
  const header = new DataView(packet.buffer)
  let supported = false,
    appSupported = false,
    version = 0,
    sent = 0,
    skipped = 0
  channel.onmessage = ({ data }) => {
    if (data === 'ready') supported = true
    if (data === 'app-pcm') appSupported = true
  }
  function fail() {
    if (version) failed(version)
    version = 0
  }
  channel.onclose = fail
  return {
    get version() {
      return version
    },
    get stats() {
      return { tabPackets: sent, lateAudioPackets: skipped }
    },
    select(id: number, app = false) {
      // Older viewers know only how to select PCM for a browser tab.
      version =
        supported && (!app || appSupported) && channel.readyState === 'open' && id === id >>> 0
          ? id
          : 0
      sent = skipped = 0
      header.setUint32(0, version)
      return version
    },
    write(id: number, bytes: Uint8Array, queuedAt?: number) {
      if (!version || id !== version || bytes.byteLength !== 3840) return
      if (
        channel.bufferedAmount >= TAB_PACKET_LIMIT * packetSize ||
        (queuedAt !== undefined && Math.abs(Date.now() - queuedAt) > TAB_DELAY_MS)
      ) {
        skipped++
        return
      }
      header.setUint32(4, sent + skipped)
      packet.set(bytes, headerSize)
      try {
        channel.send(packet)
        sent++
      } catch {
        fail()
      }
    },
  }
}

export function tabReceiver(
  pc: RTCPeerConnection,
  attach: (track?: MediaStreamTrack, output?: GainNode) => void,
  failed: () => void,
  create = appTrack,
) {
  let channel: RTCDataChannel | undefined
  let pipe: Awaited<ReturnType<typeof appTrack>> | undefined
  let version = 0,
    received = 0,
    lastSignal = -Infinity,
    lost = 0,
    expected = 0
  function clear() {
    version = 0
    lastSignal = -Infinity
    received = lost = expected = 0
    if (pipe) {
      attach()
      pipe.close()
      pipe = undefined
    }
  }
  function fail() {
    if (!version) return
    clear()
    failed()
  }
  pc.ondatachannel = ({ channel: incoming }) => {
    if (channel || incoming.label !== label) return incoming.close()
    channel = incoming
    channel.binaryType = 'arraybuffer'
    channel.onclose = fail
    channel.onmessage = ({ data }) => {
      if (!pipe || !(data instanceof ArrayBuffer) || data.byteLength !== packetSize) return
      const header = new DataView(data)
      if (header.getUint32(0) !== version) return
      // The selection can start before the receiver has created its worklet.
      const sequence = header.getUint32(4)
      if (received && sequence < expected) return
      if (received) lost += sequence - expected
      expected = sequence + 1
      if (pipe.write(new Uint8Array(data, headerSize))) lastSignal = performance.now()
      received++
    }
    const ready = () => {
      incoming.send('ready')
      incoming.send('app-pcm')
    }
    if (incoming.readyState === 'open') ready()
    else incoming.onopen = ready
  }
  return {
    clear,
    get active() {
      return version !== 0
    },
    get stats() {
      return {
        tabPackets: received,
        audioLost: lost,
        audioDrains: pipe?.drains ?? 0,
        tabSignal: performance.now() - lastSignal < 2500 ? 'detected' : 'quiet',
      }
    },
    async select(id: number) {
      if (id === version) return
      clear()
      if (!Number.isSafeInteger(id) || id <= 0 || id > 0xffffffff) return
      version = id
      if (channel?.readyState !== 'open') return fail()
      try {
        const next = await create()
        if (id !== version) return next.close()
        pipe = next
        pipe.clear(true)
        attach(pipe.track, pipe.output)
      } catch {
        if (id === version) fail()
      }
    },
  }
}
