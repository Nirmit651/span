const token = location.hash.slice(1)
history.replaceState(null, '', '/')
const title = document.querySelector('h1')
const statusLine = document.querySelector('p')
const button = document.querySelector('button')
const detail = document.querySelector('small')
let socket,
  stream,
  context,
  node,
  closed = false
function finish(reason) {
  if (closed) return
  closed = true
  stream?.getTracks().forEach((track) => track.stop())
  node?.disconnect()
  void context?.close()
  if (socket?.readyState === WebSocket.OPEN) socket.send('stop')
  socket?.close()
  title.textContent = 'Tab sound stopped'
  statusLine.textContent = reason
  button.hidden = detail.hidden = true
}
const stopped = 'Playback is local again. You can close this window.'
const expired = 'Open a new tab sound request in Span to try again.'
window.addEventListener('pagehide', () => finish(stopped))
if (!/^[a-f0-9]{64}$/.test(token)) finish(expired)
else {
  socket = new WebSocket('ws://' + location.host + '/audio', token)
  socket.onclose = () => finish(stopped)
  socket.onerror = () => finish(expired)
  socket.onopen = () => {
    if (!navigator.mediaDevices?.getSupportedConstraints().suppressLocalAudioPlayback)
      return finish('This browser does not support moving tab audio. Sound stayed here.')
    button.disabled = false
  }
}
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
    if (closed) {
      capture.getTracks().forEach((track) => track.stop())
      return
    }
    stream = capture
    const [video] = stream.getVideoTracks()
    const [audio] = stream.getAudioTracks()
    const tab = video?.getSettings().displaySurface === 'browser'
    video?.stop()
    if (!tab || !audio || audio.getSettings().suppressLocalAudioPlayback !== true)
      return finish(
        'No isolated tab audio. Choose a browser tab with Share tab audio on. ' + expired,
      )
    audio.onended = () => finish(stopped)
    context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    await context.audioWorklet.addModule('/stereo.js')
    await context.resume()
    if (closed || audio.readyState !== 'live' || context.state !== 'running') return finish(expired)
    node = new AudioWorkletNode(context, 'stereo', {
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    node.onprocessorerror = () => finish(expired)
    node.port.onmessage = ({ data }) => {
      if (!closed && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 7680)
        socket.send(data)
    }
    context.createMediaStreamSource(new MediaStream([audio])).connect(node)
    node.connect(context.destination)
    title.textContent = 'Tab sound moved'
    statusLine.textContent =
      'Leave this window open. You can minimize it while the paired computer plays this tab.'
    detail.hidden = true
    button.textContent = 'Play here again'
    button.onclick = () => finish(stopped)
    button.disabled = false
  } catch (e) {
    finish(e.name === 'NotAllowedError' ? 'No tab was shared. ' + expired : expired)
  }
}
