import { TAB_DELAY_MS } from '../src/playout.ts'

// Capture and silent tests have no speaker. Live tab playback uses the
// output device's clock, without handing a local track to a remote video player.
export async function appTrack(playback = false) {
  const context = new AudioContext({
    sampleRate: 48000,
    ...(playback ? { latencyHint: 'interactive' } : { sinkId: { type: 'none' } }),
  } as AudioContextOptions)
  try {
    await context.audioWorklet.addModule('pcm.js')
    await context.resume()
    const input = new AudioWorkletNode(context, 'pcm', {
      numberOfInputs: 0,
      outputChannelCount: [2],
    })
    const out = context.createMediaStreamDestination()
    input.connect(out)
    const output = playback ? context.createGain() : undefined
    if (output) {
      output.gain.value = 0
      input.connect(output).connect(context.destination)
    }
    const track = out.stream.getAudioTracks()[0]
    let drains = 0
    input.port.onmessage = () => drains++
    return {
      track,
      output,
      get drains() {
        return drains
      },
      write(bytes: Uint8Array) {
        if (bytes.byteLength !== 3840 || context.state !== 'running') return
        const samples = new Int16Array(bytes.buffer, bytes.byteOffset, 1920)
        input.port.postMessage(samples)
        return samples.some((s) => Math.abs(s) >= 33)
      },
      clear(tab = false) {
        drains = 0
        input.port.postMessage(tab ? 'tab' : null)
      },
      close() {
        output?.disconnect()
        input.port.close()
        track.stop()
        void context.close()
      },
    }
  } catch (e) {
    void context.close()
    throw e
  }
}

// The transceiver starts empty. A delayed Web Audio startup cannot outlive consent.
export function appSoundSender(sender: RTCRtpSender, create = appTrack) {
  let current = 0
  let active = false
  let lastSignal = -Infinity
  let lastPacket = -Infinity
  let late = 0
  let maxAge = 100
  let pipe: Awaited<ReturnType<typeof appTrack>> | undefined
  function close() {
    active = false
    pipe?.close()
    pipe = undefined
  }
  return {
    async set(version: number, enabled: boolean, tab = false) {
      if (version <= current) return false
      current = version
      active = false
      lastPacket = lastSignal = -Infinity
      late = 0
      maxAge = tab ? TAB_DELAY_MS : 100
      // Keep the RTP clock running on silence after the first opt-in. Detaching
      // and reattaching made Chromium buffer progressively more video.
      if (pipe) {
        pipe.clear(tab)
        pipe.track.enabled = enabled
        active = enabled
        return active
      }
      if (!enabled) return false
      const next = await create()
      if (version !== current) {
        next.close()
        return false
      }
      try {
        await sender.replaceTrack(next.track)
      } catch (e) {
        next.close()
        throw e
      }
      if (version !== current) {
        next.close()
        return false
      }
      pipe = next
      if (tab) pipe.clear(true)
      active = true
      return true
    },
    write(version: number, bytes: Uint8Array, queuedAt?: number) {
      if (!active || current !== version || !pipe) return
      // A delayed packet is useful only while the same source is buffered.
      if (queuedAt !== undefined && Math.abs(Date.now() - queuedAt) > maxAge) {
        late++
        return
      }
      const signal = pipe.write(bytes)
      if (signal === undefined) return
      lastPacket = performance.now()
      if (signal) lastSignal = lastPacket
    },
    diagnostics() {
      if (!active || !pipe) return
      const now = performance.now()
      const sound =
        now - lastSignal < 2500
          ? 'detected'
          : now - lastPacket < 2500
            ? 'quiet'
            : 'no recent samples'
      return { sound, late, drains: pipe.drains }
    },
    close() {
      current = Infinity
      close()
    },
  }
}
