// Device IDs stay in the viewer and expire with the window. Never ask for microphone access.
export function viewerSound(video: HTMLVideoElement, notice: (s: string) => void) {
  const sound = document.querySelector<HTMLButtonElement>('#sound')!
  const speaker = document.querySelector<HTMLSelectElement>('#speaker')!
  let running = false
  let version = 0
  function label() {
    sound.textContent = video.muted ? 'Unmute' : 'Mute'
  }
  sound.onclick = () => {
    if (!running || sound.disabled) return
    video.muted = !video.muted
    label()
    if (!video.muted) void video.play().catch(() => notice('Click the video to play sound'))
    sound.blur()
  }
  async function list() {
    if (!running || !video.setSinkId || speaker.disabled) return
    const id = ++version
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default',
      )
      if (!running || id !== version) return
      speaker.replaceChildren(
        new Option('Default speaker', ''),
        ...devices.map((d, i) => new Option(d.label || 'Output ' + (i + 1), d.deviceId)),
      )
      speaker.hidden = !devices.length
      if (video.sinkId && !devices.some((d) => d.deviceId === video.sinkId)) {
        // A disappearing headset should not redirect sound to loudspeakers.
        video.muted = true
        label()
        speaker.disabled = sound.disabled = true
        try {
          await video.setSinkId('')
          if (running && id === version)
            notice('Output disconnected. Unmute to use the default speaker.')
        } catch {
          if (running && id === version)
            notice('Output disconnected. Choose another speaker or reconnect it.')
        } finally {
          speaker.disabled = sound.disabled = false
        }
      }
      speaker.value = video.sinkId
    } catch {
      if (running && id === version) speaker.hidden = true
    }
  }
  speaker.onchange = async () => {
    if (!running || speaker.disabled) return
    const id = ++version
    speaker.disabled = true
    try {
      await video.setSinkId(speaker.value)
      if (running && id === version) notice('')
    } catch {
      if (running && id === version) {
        speaker.value = video.sinkId
        notice('Output unavailable. Check sound settings.')
      }
    } finally {
      speaker.disabled = false
      speaker.blur()
      // A headset may have disappeared while the output switch was pending.
      if (running && id === version) void list()
    }
  }
  let current: MediaStreamTrack | undefined
  function end(event?: Event) {
    if (!running) return
    running = false
    version++
    current?.removeEventListener('ended', end)
    current = undefined
    navigator.mediaDevices.removeEventListener('devicechange', list)
    sound.hidden = speaker.hidden = true
    if (event) notice('Audio ended. Video is still connected.')
  }
  return (track?: MediaStreamTrack) => {
    if (!track) return end()
    if (running || track.readyState === 'ended') return
    current = track
    running = true
    sound.hidden = false
    label()
    navigator.mediaDevices.addEventListener('devicechange', list)
    track.addEventListener('ended', end, { once: true })
    void list()
  }
}
