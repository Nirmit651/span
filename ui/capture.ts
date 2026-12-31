// The main process binds display capture to one approved window. Refresh
// video only after its owner and visibility have been rechecked by the native helper.
export function captureRecovery(
  sender: RTCRtpSender,
  stream: MediaStream,
  getVideo: () => Promise<MediaStream>,
) {
  let epoch = 0,
    pauseVersion = 0,
    paused = false
  return {
    async pause(value: boolean) {
      pauseVersion++
      paused = value
      await sender.replaceTrack(value ? null : stream.getVideoTracks()[0])
    },
    cancel() {
      epoch++
    },
    async refresh() {
      const attempt = ++epoch
      const previous = stream.getVideoTracks()[0]
      const next = (await getVideo()).getVideoTracks()[0]
      if (!next) return false
      try {
        if (attempt !== epoch || next.readyState === 'ended') return false
        next.contentHint = 'detail'
        const version = pauseVersion
        if (!paused) await sender.replaceTrack(next)
        if (attempt !== epoch) {
          if (sender.track === next) await sender.replaceTrack(paused ? null : previous)
          return false
        }
        next.onended = previous.onended
        previous.onended = null
        stream.removeTrack(previous)
        stream.addTrack(next)
        previous.stop()
        // A restore queued during replaceTrack still referenced the previous stream track.
        if (version !== pauseVersion) await sender.replaceTrack(paused ? null : next)
        return true
      } finally {
        if (!stream.getTracks().includes(next)) next.stop()
      }
    },
  }
}
// Several windows can negotiate before either peer knows the final count.
// Don't start every capturer at 4K/60 or override an existing lower limit.
export function captureRate(target: number, starting: boolean) {
  return starting ? Math.min(30, target) : target
}
// A full-HD first keyframe can saturate WebRTC's initial bitrate for a
// second. Keep small windows sharp, then remove scaling once connected.
export function startupScale({ width = 0, height = 0 }: MediaTrackSettings) {
  return width * height > 1280 * 720 ? Math.sqrt((width * height) / (960 * 540)) : 1
}
// A single cooldown lasts about 19 seconds plus up to four seconds of stagger.
// Keep existing HD captures at their size through it to avoid two extra keyframes.
export function captureSizing(refresh: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    change(before: number, after: number) {
      if (after > 20) {
        clearTimeout(timer)
        timer = undefined
      } else if (before > 20 && before <= 30) {
        timer = setTimeout(() => {
          timer = undefined
          refresh()
        }, 25000)
      }
    },
    get keepHD() {
      return timer !== undefined
    },
  }
}
// A lower encoder rate alone can leave five 4K sources capturing at 60 fps.
// Keep the source aspect ratio and allow high resolution again as shares end.
export function captureLimits(rate: number, measured = false, keepHD = false) {
  if (rate <= 20 && !measured)
    return {
      width: { max: keepHD ? 1920 : 1280 },
      height: { max: keepHD ? 1080 : 720 },
      frameRate: { ideal: rate, max: rate },
    }
  const compact = rate <= 30 || measured
  const fps = rate <= 30 ? 30 : 60
  return {
    width: { max: compact ? 1920 : 4096 },
    height: { max: compact ? 1080 : 2160 },
    frameRate: { ideal: fps, max: fps },
  }
}
