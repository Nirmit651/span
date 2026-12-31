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
