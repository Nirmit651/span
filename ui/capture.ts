// The main process binds display capture to one approved window. Refresh
// video only after its owner and visibility have been rechecked by the native helper.
export function captureRecovery(
  sender: RTCRtpSender,
  stream: MediaStream,
  getVideo: () => Promise<MediaStream>,
) {
  let epoch = 0,
    paused = false
  return {
    async pause(value: boolean) {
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
        if (paused && sender.track) await sender.replaceTrack(null)
        return true
      } finally {
        if (!stream.getTracks().includes(next)) next.stop()
      }
    },
  }
}
