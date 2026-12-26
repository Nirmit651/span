// The Web Audio graph feeds only the outgoing WebRTC track, never a local speaker.
export async function appTrack() {
  const context = new AudioContext({
    sampleRate: 48000,
    sinkId: { type: 'none' },
  } as AudioContextOptions)
  try {
    await context.resume()
  } catch (e) {
    void context.close()
    throw e
  }
  const out = context.createMediaStreamDestination()
  // Sparse loopback packets otherwise leave holes in the RTP clock after silence.
  const silence = context.createConstantSource()
  silence.offset.value = 0
  silence.connect(out)
  silence.start()
  let input = context.createGain()
  input.connect(out)
  let next = 0
  function write(bytes: Uint8Array) {
    if (bytes.byteLength !== 3840 || context.state !== 'running') return
    const now = context.currentTime
    if (next > now + 0.06) return
    const frame = context.createBuffer(2, 960, 48000)
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let signal = false
    for (let i = 0; i < 2; i++) {
      const samples = frame.getChannelData(i)
      for (let j = 0; j < samples.length; j++) {
        samples[j] = pcm.getInt16(4 * j + i * 2, true) / 32768
        if (Math.abs(samples[j]) >= 0.001) signal = true
      }
    }
    const source = context.createBufferSource()
    source.buffer = frame
    source.connect(input)
    if (next < now) next = now + 0.012
    source.start(next)
    next += 0.02
    return signal
  }
  const track = out.stream.getAudioTracks()[0]
  return {
    track,
    write,
    clear() {
      input.disconnect()
      input = context.createGain()
      input.connect(out)
      next = 0
    },
    close: () => {
      track.stop()
      void context.close()
    },
  }
}

// The transceiver starts empty. A delayed Web Audio startup cannot outlive consent.
export function appSoundSender(sender: RTCRtpSender, create = appTrack) {
  let current = 0
  let active = false
  let lastSignal = -Infinity
  let lastPacket = -Infinity
  let late = 0
  let pipe: Awaited<ReturnType<typeof appTrack>> | undefined
  function close() {
    active = false
    pipe?.close()
    pipe = undefined
  }
  return {
    async set(version: number, enabled: boolean) {
      if (version <= current) return false
      current = version
      active = false
      lastPacket = lastSignal = -Infinity
      late = 0
      // Keep the RTP clock running on silence after the first opt-in. Detaching
      // and reattaching made Chromium buffer progressively more video.
      if (pipe) {
        pipe.track.enabled = enabled
        if (!enabled) pipe.clear()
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
      active = true
      return true
    },
    write(version: number, bytes: Uint8Array, queuedAt?: number) {
      if (!active || current !== version || !pipe) return
      // Both clocks are local. Never replay queued PCM after a renderer stall.
      if (queuedAt !== undefined && Math.abs(Date.now() - queuedAt) > 100) {
        late++
        return
      }
      const signal = pipe.write(bytes)
      if (signal === undefined) return
      lastPacket = performance.now()
      if (signal) lastSignal = lastPacket
    },
    diagnostics() {
      if (!active) return
      const now = performance.now()
      const sound =
        now - lastSignal < 2500
          ? 'detected'
          : now - lastPacket < 2500
            ? 'quiet'
            : 'no recent samples'
      return { sound, late }
    },
    close() {
      current = Infinity
      close()
    },
  }
}
