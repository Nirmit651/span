// Chromium's general device list and change listener can query cameras and
// microphones. Only use an output-only picker following a local click. On
// runtimes without one, leave routing to the OS.
type OutputDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> }

export function viewerSound(
  video: HTMLVideoElement,
  notice: (s: string) => void,
  openSettings: () => void,
) {
  const sound = document.querySelector<HTMLButtonElement>('#sound')!
  const speaker = document.querySelector<HTMLSelectElement>('#speaker')!
  const settings = document.querySelector<HTMLButtonElement>('#outputSettings')!
  let current: MediaStreamTrack | undefined
  let version = 0
  let muted = false
  let direct: GainNode | undefined
  let graph: { context: AudioContext; gain: GainNode } | undefined
  function applyMute() {
    video.muted = !!graph || !!direct || muted
    if (direct) direct.gain.value = muted || graph ? 0 : video.volume
    if (graph) graph.gain.gain.value = muted ? 0 : video.volume
    sound.textContent = muted ? 'Unmute' : 'Mute'
  }
  function closeGraph() {
    if (!graph) return
    const { context, gain } = graph
    graph = undefined
    gain.disconnect()
    void context.close()
    speaker.options[1].hidden = true
    speaker.options[1].text = 'Selected speaker'
    speaker.value = ''
  }
  // Keep the old output until the new one is both selected and running.
  async function choose(track: MediaStreamTrack, revision: number) {
    const device = await (navigator.mediaDevices as OutputDevices).selectAudioOutput!()
    if (revision !== version) return
    if (device.kind !== 'audiooutput' || !device.deviceId) throw Error()
    if (device.deviceId === 'default') {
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
      await route.setSinkId(device.deviceId)
      await context.resume()
      if (revision !== version || route.sinkId !== device.deviceId || context.state !== 'running')
        throw Error()
      const gain = context.createGain()
      gain.gain.value = 0
      context.createMediaStreamSource(new MediaStream([track])).connect(gain)
      gain.connect(context.destination)
      const lostOutput = () => {
        if (graph?.context !== context) return
        // Never redirect a disconnected headset to loudspeakers unmuted.
        muted = true
        closeGraph()
        applyMute()
        notice('Output disconnected. Unmute to use the default speaker.')
      }
      context.addEventListener('error', lostOutput)
      context.addEventListener('sinkchange', () => {
        if (route.sinkId !== device.deviceId) lostOutput()
      })
      closeGraph()
      graph = { context, gain }
      speaker.options[1].text = device.label || 'Selected speaker'
      speaker.options[1].hidden = false
      applyMute()
    } catch (error) {
      void context.close()
      throw error
    }
  }
  settings.onclick = () => {
    if (!current || settings.hidden) return
    settings.blur()
    openSettings()
  }
  sound.onclick = () => {
    if (!current) return
    muted = !muted
    applyMute()
    if (!muted) void video.play().catch(() => notice('Click the video to play sound'))
    sound.blur()
  }
  speaker.onchange = async () => {
    if (!current || speaker.hidden || speaker.disabled) return
    const id = ++version
    speaker.disabled = true
    try {
      if (speaker.value === 'choose') await choose(current, id)
      else {
        closeGraph()
        applyMute()
      }
      if (id === version)
        notice(muted ? 'Output selected. Click Unmute.' : 'Playing on the selected speaker.')
    } catch (error) {
      if (id === version && (error as Error)?.name !== 'NotAllowedError')
        notice('Output unavailable. Check sound settings.')
    } finally {
      if (id === version) {
        speaker.value = graph ? 'current' : ''
        speaker.disabled = false
        speaker.blur()
      }
    }
  }
  function end(event?: Event) {
    if (!current) return
    version++
    current.removeEventListener('ended', end)
    current = undefined
    if (direct) direct.gain.value = 0
    direct = undefined
    if (graph) muted = true
    closeGraph()
    video.muted = muted
    speaker.disabled = false
    speaker.value = ''
    sound.hidden = speaker.hidden = settings.hidden = true
    if (event) notice('Audio ended. Video is still connected.')
  }
  return (track?: MediaStreamTrack, output?: GainNode) => {
    if (!track) return end()
    if (current || track.readyState === 'ended') return
    current = track
    direct = output
    muted = video.muted
    sound.hidden = false
    applyMute()
    speaker.hidden =
      typeof MediaDevices === 'undefined' ||
      typeof (MediaDevices.prototype as OutputDevices).selectAudioOutput !== 'function' ||
      typeof AudioContext === 'undefined' ||
      !('setSinkId' in AudioContext.prototype)
    settings.hidden = !speaker.hidden
    track.addEventListener('ended', end, { once: true })
  }
}
