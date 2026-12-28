const token = location.hash.slice(1)
history.replaceState(null, '', '/')
const statusLine = document.querySelector('p')
const list = document.querySelector('section')
const routes = new Map()
let socket
function endPanel() {
  for (const stop of routes.values()) stop(false)
  statusLine.textContent = 'Tab sound stopped. You can close this panel.'
  document.querySelector('small').hidden = true
}
if (!/^[a-f0-9]{64}$/.test(token)) endPanel()
else {
  socket = new WebSocket('ws://' + location.host + '/audio', token)
  socket.onclose = () => {
    endPanel()
    if (history.length === 1) window.close()
  }
  window.addEventListener('pagehide', () => {
    endPanel()
    socket.close()
  })
  socket.onmessage = ({ data }) => {
    const { id, label, remove } = JSON.parse(data)
    if (remove) routes.get(remove)?.(false)
    else addRoute(id, label)
  }
}

function addRoute(id, label) {
  const row = document.createElement('article')
  const title = document.createElement('strong')
  title.textContent = title.title = label
  title.dir = 'auto'
  const button = document.createElement('button')
  button.textContent = 'Choose tab'
  const cancel = document.createElement('button')
  cancel.textContent = '×'
  cancel.className = 'local'
  cancel.setAttribute('aria-label', 'Decline sound for ' + label)
  cancel.onclick = () => stop()
  row.append(title, button, cancel)
  list.append(row)
  row.scrollIntoView({ block: 'nearest' })
  const header = new ArrayBuffer(4)
  new DataView(header).setUint32(0, id)
  const frame = new Uint8Array(3844)
  frame.set(new Uint8Array(header))
  let stream, context, node
  routes.set(id, stop)
  function stop(notify = true) {
    if (!routes.delete(id)) return
    stream?.getTracks().forEach((track) => track.stop())
    node?.disconnect()
    void context?.close()
    if (notify && socket.readyState === WebSocket.OPEN) socket.send(header)
    row.remove()
  }
  function fail(message) {
    stop()
    statusLine.textContent = message
  }
  if (!navigator.mediaDevices?.getSupportedConstraints().suppressLocalAudioPlayback)
    return fail('This browser cannot move tab sound. Sound stayed here.')

  button.onclick = async () => {
    button.disabled = true
    try {
      const capture = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser', frameRate: { ideal: 1 }, width: { ideal: 16 } },
        audio: {
          suppressLocalAudioPlayback: true,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        monitorTypeSurfaces: 'exclude',
        surfaceSwitching: 'exclude',
        systemAudio: 'exclude',
        selfBrowserSurface: 'exclude',
      })
      if (!routes.has(id)) {
        capture.getTracks().forEach((track) => track.stop())
        return
      }
      stream = capture
      const [video] = stream.getVideoTracks()
      const [audio] = stream.getAudioTracks()
      const tab = video?.getSettings().displaySurface === 'browser'
      video?.stop()
      if (!tab || !audio || audio.getSettings().suppressLocalAudioPlayback !== true)
        return fail(
          'Sound stayed here. Request sound again and choose a tab with “Share tab audio” on.',
        )
      audio.onended = () => stop()
      context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
      await context.audioWorklet.addModule('/stereo.js')
      if (!routes.has(id)) return
      await context.resume()
      if (!routes.has(id)) return
      if (audio.readyState !== 'live' || context.state !== 'running') return stop()
      node = new AudioWorkletNode(context, 'stereo', {
        channelCount: 2,
        channelCountMode: 'explicit',
      })
      node.onprocessorerror = () => stop()
      node.port.onmessage = ({ data }) => {
        if (
          routes.has(id) &&
          socket.readyState === WebSocket.OPEN &&
          socket.bufferedAmount < 6 * routes.size * frame.length
        ) {
          frame.set(new Uint8Array(data), 4)
          socket.send(frame)
        }
      }
      context.createMediaStreamSource(new MediaStream([audio])).connect(node)
      node.connect(context.destination)
      cancel.remove()
      button.textContent = 'Play here again'
      button.className = 'local'
      button.onclick = () => stop()
      button.disabled = false
    } catch (e) {
      if (!routes.has(id)) return
      if (e.name === 'NotAllowedError') stop()
      else fail('Could not move this tab’s sound. Request it again to retry.')
    }
  }
}
