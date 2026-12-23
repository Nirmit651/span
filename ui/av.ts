// Synthetic test only. No microphone, desktop audio or speaker output.
function clock() {
  return new AudioContext({ sinkId: { type: 'none' }, sampleRate: 48000 } as AudioContextOptions)
}

// Match each color to a frequency so a missed pulse cannot pair with its neighbor.
const colors = ['#f00', '#0f0', '#00f', '#fff']
const bins = [8, 12, 16, 20]
export async function pulseSource(stream: MediaStream, delayMs: number) {
  const audio = clock()
  await audio.resume()
  const out = audio.createMediaStreamDestination()
  const gain = audio.createGain()
  gain.gain.value = 0
  const tone = audio.createOscillator()
  tone.connect(gain).connect(out)
  tone.start()
  stream.addTrack(out.stream.getAudioTracks()[0])
  let next = performance.now() + 1800,
    id = -1
  return (ctx: CanvasRenderingContext2D) => {
    const now = performance.now()
    if (now >= next) {
      id = (id + 1) % colors.length
      const start = audio.currentTime + delayMs / 1000
      tone.frequency.setValueAtTime((bins[id] * audio.sampleRate) / 512, start)
      gain.gain.setValueAtTime(0.3, start)
      gain.gain.setValueAtTime(0, start + 0.16)
      next = now + 1200
    }
    ctx.fillStyle = id >= 0 && next - now > 1040 ? colors[id] : '#000'
    ctx.fillRect(0, 0, 160, 90)
  }
}

// Compare observed onsets at the receiver. Sampling and separate audio processing
// add uncertainty. This measures the software path, not acoustic lip sync.
export async function observePulses(
  video: HTMLVideoElement,
  track: MediaStreamTrack,
  report: (ms: number) => void,
) {
  const audio = clock()
  await audio.resume()
  const analyser = audio.createAnalyser()
  analyser.fftSize = 512
  analyser.smoothingTimeConstant = 0
  audio.createMediaStreamSource(new MediaStream([track])).connect(analyser)
  const samples = new Float32Array(analyser.frequencyBinCount)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  let flash = -Infinity,
    tone = -Infinity,
    lit = false,
    loud = false,
    audioId = -1,
    videoId = -1
  function pair() {
    if (audioId === videoId && Math.abs(tone - flash) < 1000) {
      report(Math.round(tone - flash))
      tone = flash = -Infinity
    }
  }
  setInterval(() => {
    analyser.getFloatFrequencyData(samples)
    const levels = bins.map((bin) => samples[bin])
    const peak = Math.max(...levels)
    const on = peak > -32
    if (on && !loud) {
      tone = performance.now()
      audioId = levels.indexOf(peak)
      pair()
    }
    loud = on
  }, 5)
  function frame(_: number, m: VideoFrameCallbackMetadata) {
    ctx.drawImage(video, video.videoWidth / 24, video.videoHeight / 24, 1, 1, 0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    const on = Math.max(r, g, b) > 180
    if (on && !lit) {
      flash = m.expectedDisplayTime
      videoId = Math.min(r, g, b) > 180 ? 3 : r > 180 ? 0 : g > 180 ? 1 : 2
      pair()
    }
    lit = on
    video.requestVideoFrameCallback(frame)
  }
  video.requestVideoFrameCallback(frame)
}
