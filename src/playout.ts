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
  let target = 0,
    noisy = 0,
    unbalanced = 0,
    remaining = 0,
    recovery = 0,
    previousGaps = NaN,
    previousFrozen = NaN
  function apply(ms: number) {
    if (target === ms) return
    target = ms
    for (const receiver of pc.getReceivers()) {
      if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = ms || null
    }
  }
  function reset() {
    noisy = unbalanced = remaining = recovery = 0
    previousGaps = previousFrozen = NaN
    apply(0)
  }
  return {
    reset,
    sample(fps: number, jitter: number, gaps = NaN, frozen = NaN, bufferDelta = NaN) {
      const moving = fps >= 8
      const interrupted = gaps > previousGaps || frozen - previousFrozen >= 250
      previousGaps = gaps
      previousFrozen = frozen
      noisy = moving && jitter >= 12 ? noisy + 1 : 0
      // After a burst, one track can stay hundreds of ms behind even at low jitter.
      unbalanced = moving && Math.abs(bufferDelta) >= 120 ? unbalanced + 1 : 0
      // Protect against repeat bursts without keeping the peak delay for two minutes.
      if (moving && interrupted && (target || noisy >= 2 || unbalanced >= 2)) {
        recovery = 30
        remaining = 120
      } else {
        recovery = moving ? Math.max(0, recovery - 1) : 0
        if (unbalanced >= 2 || noisy >= 2 || (noisy && target)) remaining = Math.max(remaining, 15)
        else remaining = Math.max(0, Math.min(remaining, moving ? 120 : 15) - 1)
      }
      // WebRTC can use the larger track target for both. Step down gradually
      // so the picture doesn't jump ahead while the sound catches up.
      const goal = !moving || remaining <= 6 ? 0 : recovery ? 350 : 150
      apply(Math.max(target - 25, Math.min(goal, target + 50)))
      return target
    },
  }
}
