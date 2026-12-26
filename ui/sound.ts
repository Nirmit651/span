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
    video.muted = !video.muted
    label()
    if (!video.muted) void video.play().catch(() => notice('Click the video to play sound'))
    sound.blur()
  }
  async function list() {
    if (!running || !video.setSinkId) return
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
        await video.setSinkId('')
        notice('Output disconnected. Unmute to use the default speaker.')
      }
      speaker.value = video.sinkId
    } catch {
      speaker.hidden = true
    }
  }
  speaker.onchange = async () => {
    speaker.disabled = true
    try {
      await video.setSinkId(speaker.value)
      notice('')
    } catch {
      speaker.value = video.sinkId
      notice('Output unavailable. Check sound settings.')
    } finally {
      speaker.disabled = false
      speaker.blur()
    }
  }
  return (track: MediaStreamTrack) => {
    if (running) return
    running = true
    sound.hidden = false
    label()
    navigator.mediaDevices.addEventListener('devicechange', list)
    void list()
    track.addEventListener(
      'ended',
      () => {
        running = false
        navigator.mediaDevices.removeEventListener('devicechange', list)
        sound.hidden = speaker.hidden = true
        notice('Audio ended. Video is still connected.')
      },
      { once: true },
    )
  }
}
