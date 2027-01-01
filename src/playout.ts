// Tab capture can arrive in a single burst after a 340 ms browser stall.
// Allow two extra 20 ms packets in flight before the renderer acknowledges.
export const TAB_DELAY_MS = 360
export const TAB_PACKET_LIMIT = TAB_DELAY_MS / 20 + 2

// Disposable fixtures only. On some 10-bit Windows displays the decoded
// background and stripe both saturate green and blue. Red still separates them.
export function stripePosition(pixels: Uint8ClampedArray) {
  const cyan = (i: number) => pixels[i] < 50 && pixels[i + 1] > 210 && pixels[i + 2] > 210
  const clipped = cyan(16) && cyan(pixels.length - 20)
  let width = 0
  for (let i = 0; i <= pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2]
    if (clipped ? r > 80 && g > 210 && b > 210 : g > 180 && g - b > 50) {
      width++
      continue
    }
    if (width >= (clipped ? 7 : 3) && width <= 16) return i / 4 - width
    width = 0
  }
  return -1
}

// A busy renderer can skip JS callbacks while the compositor keeps presenting.
// Keep the raw interval as well as the minimum provable frame gap.
export function presentationTimes() {
  let previous = 0
  const stats = { presented: 0, firstFrameMs: 0, longestGapMs: 0, callbackGapMs: 0 }
  return {
    stats,
    observe({ presentationTime, presentedFrames }: VideoFrameCallbackMetadata) {
      if (presentedFrames <= stats.presented) return
      if (!stats.presented) stats.firstFrameMs = Math.round(presentationTime)
      else {
        const gap = presentationTime - previous
        const count = presentedFrames - stats.presented
        stats.callbackGapMs = Math.max(stats.callbackGapMs, Math.round(gap))
        stats.longestGapMs = Math.max(stats.longestGapMs, Math.round(gap / count))
      }
      previous = presentationTime
      stats.presented = presentedFrames
    },
  }
}

// WebRTC accumulates seconds since the stream began. Compare adjacent samples
// so a growing buffer is visible without including startup in every interval.
type Counters = {
  id: string
  jitterBufferEmittedCount?: number
  jitterBufferDelay?: number
  jitterBufferMinimumDelay?: number
  jitterBufferTargetDelay?: number
  framesDecoded?: number
  totalDecodeTime?: number
}
export function playoutTimes() {
  let previous: Counters | undefined
  return (current: Counters) => {
    const last = previous
    previous = current
    if (!last || current.id !== last.id) return {}
    const average = (sum: keyof Counters, count: keyof Counters) => {
      const n = Number(current[count]) - Number(last[count])
      const seconds = Number(current[sum]) - Number(last[sum])
      if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(seconds) || seconds < 0) return
      return Math.round((10000 * seconds) / n) / 10
    }
    return {
      buffer: average('jitterBufferDelay', 'jitterBufferEmittedCount'),
      minimum: average('jitterBufferMinimumDelay', 'jitterBufferEmittedCount'),
      target: average('jitterBufferTargetDelay', 'jitterBufferEmittedCount'),
      decode: average('totalDecodeTime', 'framesDecoded'),
    }
  }
}

// One sample per second. Give moving, view-only streams time to absorb Wi-Fi
// bursts. Never ask WebRTC to hold extra frames during interactive control.
export function playoutReserve(pc: Pick<RTCPeerConnection, 'getReceivers'>) {
  let videoTarget = 0,
    audioTarget = 0,
    noisy = 0,
    direction = 0,
    alignment = 0,
    alignFor = 0,
    remaining = 0,
    recovery = 0,
    previousGaps = NaN,
    previousFrozen = NaN
  function apply(video: number, audio: number) {
    if (video === videoTarget && audio === audioTarget) return
    videoTarget = video
    audioTarget = audio
    for (const receiver of pc.getReceivers()) {
      const ms = receiver.track?.kind === 'audio' ? audio : video
      if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = ms || null
    }
  }
  const step = (current: number, goal: number) =>
    Math.max(current - 25, Math.min(goal, current + 50))
  function clearHistory() {
    noisy = direction = alignment = alignFor = remaining = recovery = 0
    previousGaps = previousFrozen = NaN
  }
  function reset() {
    clearHistory()
    apply(0, 0)
  }
  function pictureDelay(fps: number, audioMs: number, senderDelay: number) {
    return fps >= 8 && senderDelay && Number.isFinite(audioMs)
      ? Math.min(400, Math.round((audioMs + senderDelay) / 25) * 25)
      : 0
  }
  return {
    reset,
    // Build the tab delay across displayed frames. A single large jump
    // otherwise freezes the picture when sound starts or a drag ends.
    tabFrame() {
      if (!audioTarget && videoTarget < TAB_DELAY_MS)
        apply(Math.min(TAB_DELAY_MS, videoTarget + 20), 0)
    },
    // A single window can run at 60 fps and still have a separate PCM clock.
    // Match that clock without carrying over the multi-window jitter reserve.
    followSound(fps: number, audioMs: number, senderDelay: number) {
      clearHistory()
      apply(step(videoTarget, pictureDelay(fps, audioMs, senderDelay)), 0)
      return videoTarget
    },
    get audioTarget() {
      return audioTarget
    },
    get videoTarget() {
      return videoTarget
    },
    sample(
      fps: number,
      jitter: number,
      gaps = NaN,
      frozen = NaN,
      videoMs = NaN,
      audioMs = NaN,
      senderDelay = 0,
    ) {
      const moving = fps >= 8
      const interrupted = gaps > previousGaps || frozen - previousFrozen >= 250
      previousGaps = gaps
      previousFrozen = frozen
      noisy = moving && jitter >= 12 ? noisy + 1 : 0
      // Receive stats exclude the PCM queue. Let the picture follow independent
      // audio without also asking the audio track to wait.
      const delta = videoMs - audioMs - senderDelay
      const picture = pictureDelay(fps, audioMs, senderDelay)
      const skew =
        moving && Number.isFinite(delta) && (delta >= 120 || (!picture && delta <= -120))
          ? Math.sign(delta)
          : 0
      if (skew && skew === direction) {
        // A brief audio backlog can unwind while the decoder is still adding
        // video delay. Avoid pushing the picture further back during that burst.
        alignment =
          skew > 0
            ? Math.min(600, Math.floor((videoMs - senderDelay) / 50) * 50)
            : -Math.min(250, Math.round(audioMs / 50) * 50)
        alignFor = 15
      } else alignFor = moving && Number.isFinite(delta) ? Math.max(0, alignFor - 1) : 0
      direction = skew
      const target = Math.max(picture ? 0 : videoTarget, audioTarget)
      // Protect against repeat bursts without keeping the peak delay for two minutes.
      if (moving && interrupted && (target || noisy >= 2 || alignFor)) {
        recovery = 30
        remaining = 120
      } else {
        recovery = moving ? Math.max(0, recovery - 1) : 0
        if (alignFor || noisy >= 2 || (noisy && target)) remaining = Math.max(remaining, 15)
        else remaining = Math.max(0, Math.min(remaining, moving ? 120 : 15) - 1)
      }
      // Raising both targets to chase a slow track can push it even further
      // behind. Only ask the faster track for extra time beyond the jitter reserve.
      const base = !moving || remaining <= 6 ? 0 : recovery && !alignFor ? 350 : 150
      const correction = alignFor ? alignment : 0
      apply(
        step(videoTarget, Math.max(picture, base, -correction)),
        step(audioTarget, Math.max(base, correction)),
      )
      return Math.max(videoTarget, audioTarget)
    },
  }
}
