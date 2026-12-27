// Device IDs stay in the viewer and expire with the window. Never ask for microphone access.
export function viewerSound(video: HTMLVideoElement, notice: (s: string) => void) {
  const sound = document.querySelector<HTMLButtonElement>('#sound')!
  const speaker = document.querySelector<HTMLSelectElement>('#speaker')!
  let running = false
  let version = 0
  // WebRTC's element output can be shared by multiple players. For an explicit
  // destination, route only this viewer's remote track through its own graph.
  let graph: { context: AudioContext; gain: GainNode; id: string } | undefined
  let muted = false
  const output = () => graph?.id ?? video.sinkId
  function applyMute() {
    video.muted = !!graph || muted
    if (graph) graph.gain.gain.value = muted ? 0 : video.volume
    label()
  }
  function closeGraph() {
    if (!graph) return
    graph.gain.disconnect()
    void graph.context.close()
    graph = undefined
  }
  async function switchOutput(device: string, revision: number) {
    if (typeof AudioContext === 'undefined' || !('setSinkId' in AudioContext.prototype)) {
      await video.setSinkId(device)
      if (video.sinkId !== device) throw Error()
      return
    }
    if (!device) {
      closeGraph()
      applyMute()
      return
    }
    const context = new AudioContext({
      latencyHint: 'interactive',
      sinkId: { type: 'none' },
    } as AudioContextOptions)
    try {
      const route = context as AudioContext & {
        setSinkId: (id: string) => Promise<void>
        sinkId: string
      }
      await route.setSinkId(device)
      await context.resume()
      if (
        !current ||
        revision !== version ||
        route.sinkId !== device ||
        context.state !== 'running'
      )
        throw Error()
      const gain = context.createGain()
      gain.gain.value = 0
      context.createMediaStreamSource(new MediaStream([current])).connect(gain)
      gain.connect(context.destination)
      closeGraph()
      graph = { context, gain, id: device }
      applyMute()
    } catch (error) {
      void context.close()
      throw error
    }
  }
  function label() {
    sound.textContent = muted ? 'Unmute' : 'Mute'
  }
  sound.onclick = () => {
    if (!running || sound.disabled) return
    muted = !muted
    applyMute()
    if (!muted) void video.play().catch(() => notice('Click the video to play sound'))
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
      if (output() && !devices.some((d) => d.deviceId === output())) {
        // A disappearing headset should not redirect sound to loudspeakers.
        muted = true
        applyMute()
        speaker.disabled = sound.disabled = true
        try {
          await switchOutput('', id)
          if (running && id === version)
            notice('Output disconnected. Unmute to use the default speaker.')
        } catch {
          if (running && id === version)
            notice('Output disconnected. Choose another speaker or reconnect it.')
        } finally {
          speaker.disabled = sound.disabled = false
        }
      }
      speaker.value = output()
    } catch {
      if (running && id === version) speaker.hidden = true
    }
  }
  speaker.onchange = async () => {
    if (!running || speaker.disabled) return
    const id = ++version
    speaker.disabled = true
    try {
      await switchOutput(speaker.value, id)
      if (running && id === version)
        notice(muted ? 'Output selected. Click Unmute.' : 'Playing here. Source audio stays on.')
    } catch {
      if (running && id === version) {
        speaker.value = output()
        notice('Output unavailable. Check sound settings.')
      }
    } finally {
      speaker.disabled = false
      speaker.blur()
      // A restarted track couldn't refresh while this switch disabled the picker.
      if (running) void list()
    }
  }
  let current: MediaStreamTrack | undefined
  function end(event?: Event) {
    if (!running) return
    running = false
    version++
    current?.removeEventListener('ended', end)
    // The approved track can restart later. Never fall through to the
    // default loudspeaker after an explicit route has been closed.
    if (graph) muted = true
    closeGraph()
    video.muted = muted
    current = undefined
    navigator.mediaDevices.removeEventListener('devicechange', list)
    sound.hidden = speaker.hidden = true
    if (event) notice('Audio ended. Video is still connected.')
  }
  return (track?: MediaStreamTrack) => {
    if (!track) return end()
    if (running || track.readyState === 'ended') return
    muted = video.muted
    current = track
    running = true
    sound.hidden = false
    label()
    navigator.mediaDevices.addEventListener('devicechange', list)
    track.addEventListener('ended', end, { once: true })
    void list()
  }
}
