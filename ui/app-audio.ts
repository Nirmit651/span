// The Web Audio graph feeds only the outgoing WebRTC track, never a local speaker.
export async function appTrack() {
  const context = new AudioContext({
    sampleRate: 48000,
    sinkId: { type: 'none' },
  } as AudioContextOptions)
  await context.resume()
  const out = context.createMediaStreamDestination()
  // Sparse loopback packets otherwise leave holes in the RTP clock after silence.
  const silence = context.createConstantSource()
  silence.offset.value = 0
  silence.connect(out)
  silence.start()
  let next = 0
  function write(bytes: Uint8Array) {
    if (bytes.byteLength !== 3840 || context.state !== 'running') return
    const now = context.currentTime
    if (next > now + 0.06) return
    const frame = context.createBuffer(2, 960, 48000)
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i < 2; i++) {
      const samples = frame.getChannelData(i)
      for (let j = 0; j < samples.length; j++)
        samples[j] = pcm.getInt16(4 * j + i * 2, true) / 32768
    }
    const source = context.createBufferSource()
    source.buffer = frame
    source.connect(out)
    if (next < now) next = now + 0.012
    source.start(next)
    next += 0.02
  }
  const track = out.stream.getAudioTracks()[0]
  return {
    track,
    write,
    close: () => {
      track.stop()
      void context.close()
    },
  }
}
