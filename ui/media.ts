import {
  captureLimits,
  captureRate,
  captureRecovery,
  captureSizing,
  startupScale,
} from './capture.ts'
import {
  playoutReserve,
  playoutTimes,
  presentationTimes,
  stripePosition,
  TAB_DELAY_MS,
} from '../src/playout.ts'
import { appSoundSender, appTrack } from './app-audio.ts'
import { tabReceiver, tabSender } from './tab-stream.ts'
import { MediaRecovery } from '../src/recovery.ts'
import { viewerSound } from './sound.ts'
import { directSDP, KeyState, locate, viewerPointer, type Action } from '../src/input.ts'
import { observePulses, pulseSource } from './av.ts'
const { send, listen } = window.span
const video = document.querySelector('video')!
const stats = document.getElementById('stats')!
const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' })
let stream: MediaStream | undefined,
  sender = false,
  started = false
let capturedAudio: ReturnType<typeof appSoundSender> | undefined
let outgoingTab: ReturnType<typeof tabSender> | undefined
let incomingTab: ReturnType<typeof tabReceiver> | undefined
let testSoundVersion = 0
let lastAudioPackets = 0
let remoteAudio: MediaStreamTrack | undefined
let independentAudio = false
let bufferedSound = false
let soundActive = true
let pictureReady = false
let lastSignal = performance.now()
let minimized = false
let capture: ReturnType<typeof captureRecovery> | undefined
let verifyPattern = false
let avTest = false
let measurePulses = false
const presentation = presentationTimes()
let traceStartup = false
let connectedAt: number | undefined
let lastFrame: VideoFrameCallbackMetadata | undefined
let listenTest = false
let generated = 0
let controlEnabled = false
let pressedPointer: number | undefined
let granted = false,
  desktopControl = false,
  hiddenSource = false,
  blocked = false
let message = 'Connecting…'
const access = document.getElementById('access')!
const reserve = playoutReserve(pc)
const senderDelay = () =>
  (independentAudio || incomingTab?.active) && soundActive ? (bufferedSound ? TAB_DELAY_MS : 80) : 0
let interactiveUntil = 0
const canBuffer = () =>
  !sender &&
  (frameRate < 60 || senderDelay() > 0) &&
  pictureReady &&
  (!granted ||
    (bufferedSound &&
      soundActive &&
      pressedPointer === undefined &&
      performance.now() >= interactiveUntil)) &&
  !desktopControl &&
  !recovery.waiting
function updateViewer() {
  const waiting = recovery.waiting
  if (!canBuffer()) reserve.reset()
  controlEnabled = pictureReady && granted && !waiting && !hiddenSource && !desktopControl
  if (!controlEnabled) {
    pressedPointer = undefined
    keyboard.reset()
  }
  access.textContent = controlEnabled
    ? blocked
      ? 'Click to refocus or return window'
      : 'Control enabled'
    : desktopControl
      ? 'Desktop control active'
      : 'View only'
  stats.textContent = hiddenSource
    ? 'Restore the original window or switch back to its desktop'
    : waiting
      ? 'Waiting for live video…'
      : message
}
function notice(s: string) {
  message = s
  updateViewer()
}
const sound = viewerSound(video, notice, () => send('outputSettings'))
function tabOutput(track?: MediaStreamTrack, output?: GainNode) {
  sound()
  if (track) sound(track, output)
  // Only the generated load fixtures inspect the worklet's samples.
  if (avTest) Object.assign(window, { testTabTrack: track })
}
const showOriginal = document.querySelector<HTMLButtonElement>('#showOriginal')!
const requestSound = document.querySelector<HTMLButtonElement>('#requestSound')!
const returnSound = document.querySelector<HTMLButtonElement>('#returnSound')!
returnSound.onclick = () => {
  returnSound.blur()
  incomingTab?.clear()
  send('returnSound')
}
showOriginal.onclick = () => {
  showOriginal.blur()
  send('showOriginal')
}
requestSound.onclick = () => {
  requestSound.blur()
  requestSound.hidden = true
  notice('Waiting for sound approval…')
  send('requestSound')
}
const recovery = new MediaRecovery(
  (waiting) => {
    if (waiting && controlEnabled) resetInput()
    send('interrupted', waiting)
    updateViewer()
  },
  () => stop('Stream disconnected. Check the network and share the window again.'),
)
const videoTimes = playoutTimes()
const audioTimes = playoutTimes()
let prevBytes = 0,
  prevTime = 0
let latency: number | undefined
function measureFrame(now: number, m: VideoFrameCallbackMetadata) {
  if (traceStartup) {
    const gap = lastFrame && m.presentationTime - lastFrame.presentationTime
    if (!lastFrame || m.presentedFrames <= 5 || (gap && gap >= 250)) {
      // Keep network arrival, decode and compositor intervals separate. No pixels
      // or device identifiers are included in these synthetic-test diagnostics.
      send('startupFrame', {
        connectedAt,
        now,
        previous: lastFrame,
        frame: m,
        dropped: video.getVideoPlaybackQuality().droppedVideoFrames,
      })
    }
    lastFrame = m
  }
  if (avTest) presentation.observe(m)
  recovery.frame(m.receiveTime ?? m.presentationTime)
  if (!pictureReady && !recovery.waiting) {
    pictureReady = true
    updateViewer()
    send('presented')
  }
  if (bufferedSound && soundActive && canBuffer()) reserve.tabFrame()
  latency =
    m.captureTime !== undefined && m.expectedDisplayTime >= m.captureTime
      ? Math.round(m.expectedDisplayTime - m.captureTime)
      : undefined
  video.requestVideoFrameCallback(measureFrame)
}
video.requestVideoFrameCallback(measureFrame)
const stop = (reason = '') => send('stop', reason)
document.getElementById('stop')!.onclick = () => stop()
pc.onconnectionstatechange = () => {
  if (traceStartup && pc.connectionState === 'connected') connectedAt ??= performance.now()
  recovery.change(pc.connectionState, !sender)
  if (pc.connectionState === 'connected' && startingCapture && !warmup) {
    warmup = window.setTimeout(() => {
      startingCapture = false
      scale = 1
      void updateRate()
    }, 1500)
  }
}
pc.ontrack = (event) => {
  if (measurePulses && event.track.kind === 'audio')
    void observePulses(
      video,
      event.track,
      (offset) => {
        if (!listenTest || (!video.muted && !video.paused)) send('offset', offset)
      },
      () => send('tone'),
    ).catch(() => stop('Audio probe unavailable'))
  if (event.track.kind === 'audio') {
    remoteAudio = event.track
    remoteAudio.enabled = soundActive && !incomingTab?.active
    if (incomingTab?.active) return
  }
  // A track may arrive without an MSID, or in a different stream. Never
  // replace the picture with an audio-only stream (or lose the audio).
  if (video.srcObject instanceof MediaStream) {
    independentAudio = !event.streams.includes(video.srcObject)
    if (!video.srcObject.getTracks().includes(event.track)) video.srcObject.addTrack(event.track)
    return
  }
  video.srcObject = event.streams[0] ?? new MediaStream([event.track])
  video.onplaying = () => {
    if (message === 'Connecting…' || message === 'Click to play audio') notice('')
  }
  video.play().catch(() => {
    notice('Click to play audio')
  })
}
video.onclick = () => {
  void video.play()
}
window.onpagehide = () => {
  capture?.cancel()
  incomingTab?.clear()
  recovery.close()
  capturedAudio?.close()
  stream?.getTracks().forEach((t) => t.stop())
  pc.close()
}
let videoSender: RTCRtpSender | undefined
let frameRate = 60,
  adjustCapture = false,
  startingCapture = false,
  scale = 1,
  warmup = 0,
  applying = false
const currentRate = () => captureRate(frameRate, startingCapture)
const sizing = captureSizing(() => void updateRate())
async function updateRate() {
  if (!videoSender || applying || !pc.remoteDescription || pc.signalingState !== 'stable') return
  applying = true
  try {
    while (pc.signalingState === 'stable') {
      const params = videoSender.getParameters()
      if (!params.encodings.length) break
      const desired = currentRate()
      const keepHD = sizing.keepHD
      const encoding = params.encodings[0]
      const desiredScale = scale
      if (
        (encoding.maxFramerate ?? 60) !== desired ||
        (encoding.scaleResolutionDownBy ?? 1) !== desiredScale
      ) {
        encoding.maxFramerate = desired
        encoding.scaleResolutionDownBy = desiredScale
        await videoSender.setParameters(params)
      }
      const track = stream?.getVideoTracks()[0]
      if (track && adjustCapture) {
        const { width, frameRate: fps } = track.getConstraints()
        const limits = captureLimits(desired, false, keepHD)
        if (
          typeof width !== 'object' ||
          width.max !== limits.width.max ||
          typeof fps !== 'object' ||
          fps.max !== limits.frameRate.max
        )
          await track
            .applyConstraints(limits)
            .catch(() => console.warn('Capture kept its previous size'))
      }
      if (
        desired === currentRate() &&
        keepHD === sizing.keepHD &&
        desiredScale === scale &&
        track === stream?.getVideoTracks()[0]
      )
        break
    }
  } catch {
    // A codec may reject a live change. Keep the stream and its audio running.
    console.warn('Video frame rate adjustment unavailable')
  } finally {
    applying = false
  }
}
async function negotiate() {
  const desc = sender ? await pc.createOffer() : await pc.createAnswer()
  pc.onicegatheringstatechange = () => {
    if (pc.iceGatheringState !== 'complete') return
    const { type, sdp } = pc.localDescription!
    send('signal', { type, sdp: directSDP(sdp) })
  }
  await pc.setLocalDescription(desc)
}
async function start(data: any) {
  if (started) return
  started = true
  sender = data.sender
  if (!sender)
    incomingTab = tabReceiver(
      pc,
      tabOutput,
      () => {
        notice('Audio interrupted. Request sound again.')
        send('audioUnavailable')
      },
      () => appTrack(!avTest || !video.muted),
    )
  frameRate = data.frameRate ?? 60
  avTest = data.avTest === true
  traceStartup = avTest && !sender && data.traceStartup === true
  // Continuous-tone load tests have no flashes. Avoid a synchronous GPU
  // readback on every decoded frame while measuring their playback.
  measurePulses = avTest && !data.videoOnly
  if (avTest) video.muted = true
  listenTest = avTest && data.listenTest === true && !sender
  if (listenTest) {
    video.volume = 0.1
    if (data.speakerTest) video.muted = false
    document.title = 'Span • Speaker check'
    document.getElementById('stop')!.textContent = 'End test'
  }
  if (sender) {
    startingCapture = !data.measure
    if (data.synthetic) {
      const canvas = document.createElement('canvas')
      canvas.width = 1920
      canvas.height = 1080
      const ctx = canvas.getContext('2d')!
      // A hidden Windows sender can throttle animation callbacks to one per second.
      stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
      const pulse = avTest
        ? await pulseSource(
            stream,
            data.delayMs,
            data.pcmTest,
            data.videoOnly,
            data.switchTest
              ? () => {
                  const version = testSoundVersion
                  return (bytes) => capturedAudio?.write(version, bytes)
                }
              : undefined,
          )
        : undefined
      let next = performance.now()
      const draw = () => {
        ctx.fillStyle = '#17372e'
        ctx.fillRect(0, 0, 1920, 1080)
        ctx.fillStyle = '#8eff81'
        ctx.fillRect((performance.now() / 3) % 1800, 100, 100, 880)
        pulse?.(ctx)
        track.requestFrame()
        generated++
        next = Math.max(next + 1000 / 60, performance.now())
        setTimeout(draw, next - performance.now())
      }
      draw()
    } else {
      adjustCapture = !data.measure
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: captureLimits(currentRate(), data.measure),
        audio: data.audio,
      })
    }
    if (data.audio && !stream.getAudioTracks().length) send('audioUnavailable')
    // App and tab audio start on an independent Web Audio clock, often long
    // after the picture. Sharing an MSID lets a late audio start hold back
    // decoded video. The viewer joins both tracks in its single media element.
    const soundStream =
      data.allowAppSound || data.pcmTest ? new MediaStream(stream.getAudioTracks()) : stream
    for (const track of stream.getTracks()) {
      track.onended = () => {
        if (track.kind === 'audio') send('audioUnavailable')
        else if (data.nativeWindow) send('captureEnded')
        else stop('Capture ended')
      }
      if (track.kind === 'video') {
        track.contentHint = 'detail'
        if (startingCapture) scale = startupScale(track.getSettings())
      }
      const tx = pc.addTransceiver(track, {
        direction: 'sendonly',
        streams: [track.kind === 'audio' ? soundStream : stream],
        sendEncodings:
          track.kind === 'video' && startingCapture
            ? [{ maxFramerate: currentRate(), scaleResolutionDownBy: scale }]
            : undefined,
      })
      if (track.kind === 'video') {
        videoSender = tx.sender
        capture = captureRecovery(tx.sender, stream, () =>
          navigator.mediaDevices.getDisplayMedia({
            video: captureLimits(currentRate(), data.measure, sizing.keepHD),
            audio: false,
          }),
        )
        const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? []
        if (codecs.some((c) => c.mimeType === 'video/H264'))
          tx.setCodecPreferences(
            codecs.sort(
              (a, b) => Number(b.mimeType === 'video/H264') - Number(a.mimeType === 'video/H264'),
            ),
          )
      }
    }
    if (data.allowAppSound) {
      const tx = pc.addTransceiver('audio', { direction: 'sendonly', streams: [soundStream] })
      capturedAudio = appSoundSender(tx.sender)
      outgoingTab = tabSender(pc, (version) => send('audioUnavailable', version))
    }
    await negotiate()
  }
}
listen(async (op, data) => {
  try {
    if (op === 'pcm' && sender) {
      if (outgoingTab?.version) outgoingTab.write(data.version, data.bytes, data.queuedAt)
      else capturedAudio?.write(data.version, data.bytes, data.queuedAt)
      send('audioAck', data.version)
      return
    }
    if (op === 'audioFailed') send('audioUnavailable', data)
    if (op === 'appSound' && sender) {
      try {
        if (!capturedAudio) throw Error()
        const pcm = outgoingTab?.select(
          data.enabled && (data.tab || data.move) && !data.testRtp ? data.version : 0,
          data.move === true,
        )
        if (pcm) {
          await capturedAudio.set(data.version, false)
          if (!avTest) send('appAudio', { version: pcm, pcm: true })
          return
        }
        if (await capturedAudio.set(data.version, data.enabled, data.tab)) {
          if (avTest) testSoundVersion = data.version
          else send('appAudio', data.version)
        }
      } catch {
        send('audioUnavailable', data.version)
      }
    }
    if (op === 'parked' && !sender) showOriginal.hidden = !data
    if (op === 'soundOffered' && !sender) {
      requestSound.hidden = false
      if (message === 'Waiting for sound approval…') notice('')
    }
    if (op === 'tabSound' && !sender) {
      bufferedSound = data === true || typeof data === 'number'
      void incomingTab?.select(typeof data === 'number' ? data : 0)
    }
    if (op === 'soundDeclined' && !sender) notice('Sound stayed on the original computer.')
    if (op === 'soundActive' && !sender) {
      requestSound.hidden = true
      if (message === 'Waiting for sound approval…') notice('')
      soundActive = data === true || data === 'app'
      returnSound.hidden = !bufferedSound && data !== 'app'
      lastSignal = performance.now()
      if (!soundActive)
        notice(
          returnSound.hidden
            ? 'Sound stayed on the original computer.'
            : 'Waiting for tab selection…',
        )
      else if (bufferedSound)
        notice(data === 'app' ? 'Playing app audio here' : 'Playing tab audio here')
      else if (message === 'Sound stayed on the original computer.') notice('')
      // Stopping capture cannot recall packets already queued at the viewer.
      // Silence the receiver too, without changing the listener's mute setting.
      if (remoteAudio) remoteAudio.enabled = soundActive && !incomingTab?.active
      if (!soundActive) sound()
      if (!soundActive || !canBuffer()) reserve.reset()
    }
    if (op === 'returnHint')
      document.getElementById('stop')!.textContent = data ? 'Release to return' : 'Return window'
    if (op === 'verifyPattern') verifyPattern = true
    if (
      op === 'desktopControl' ||
      op === 'viewerPaused' ||
      op === 'sourceHidden' ||
      op === 'senderInterrupted' ||
      op === 'access' ||
      op === 'keyboardBlocked'
    ) {
      if (op === 'desktopControl') desktopControl = data === true
      if (op === 'sourceHidden') hiddenSource = data === true
      requestSound.disabled = hiddenSource || desktopControl
      returnSound.disabled = showOriginal.disabled = desktopControl
      if (op === 'viewerPaused') minimized = data === true
      if (!sender) recovery.visibility(hiddenSource || minimized)
      if (op === 'senderInterrupted' && !sender) recovery.senderInterrupted(data === true)
      if (op === 'keyboardBlocked') blocked = data === true
      if (op === 'access') {
        granted = data === true
        if (!granted) blocked = false
      }
      updateViewer()
    }
    if (op === 'measureVideo' && !sender)
      requestAnimationFrame(() => {
        send('resize', [video.clientWidth, video.clientHeight])
      })
    if (op === 'start') await start(data)
    if (op === 'videoRate') {
      if (sender) sizing.change(frameRate, data)
      frameRate = data
      if (sender) void updateRate()
      else if (!canBuffer()) reserve.reset()
    }
    if (op === 'signal') {
      await pc.setRemoteDescription(data)
      if (!sender) await negotiate()
      else void updateRate()
    }
    // Detach video only. Disabling a track would transmit black frames during the pause.
    if (op === 'pause') await capture?.pause(data)
    if (op === 'refreshCapture' && capture) {
      if (data) {
        if (await capture.refresh().catch(() => false)) void updateRate()
        else send('refreshFailed', data)
      } else capture.cancel()
    }
    if (op === 'end') {
      capture?.cancel()
      incomingTab?.clear()
      recovery.close()
      capturedAudio?.close()
      stream?.getTracks().forEach((t) => t.stop())
      pc.close()
    }
  } catch (e) {
    stop(
      'Media error • ' + (e as Error).name + ' • Check capture permission and reopen the window.',
    )
  }
})
setInterval(async () => {
  if (pc.connectionState !== 'connected') return
  const report = await pc.getStats()
  const metric: Record<string, number | string> = {}
  if (videoSender && avTest) {
    metric.encoderLimit = videoSender.getParameters().encodings[0]?.maxFramerate ?? 60
    const { width, frameRate } = videoSender.track?.getConstraints() ?? {}
    if (typeof width === 'object' && width.max) metric.captureWidth = width.max
    if (typeof frameRate === 'object' && frameRate.max) metric.captureFps = frameRate.max
  }
  const appSound = capturedAudio?.diagnostics()
  if (appSound) {
    metric.appSound = appSound.sound
    metric.lateAudioPackets = appSound.late
    metric.audioDrains = appSound.drains
  }
  if (generated) metric.generated = generated
  // In the disposable test only, locate the moving green stripe in decoded pixels.
  if (verifyPattern && video.videoWidth) {
    const canvas = document.createElement('canvas')
    canvas.width = 100
    canvas.height = 1
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, video.videoHeight / 2, video.videoWidth, 1, 0, 0, 100, 1)
    const pixels = ctx.getImageData(0, 0, 100, 1).data
    metric.response = Number(pixels[16] > 145 && pixels[18] > 125 && pixels[17] < 120)
    metric.pattern = stripePosition(pixels)
  }
  if (latency !== undefined) metric.captureToDisplay = latency
  report.forEach((r) => {
    if (!sender && r.type === 'inbound-rtp') {
      if (r.kind === 'audio' && incomingTab?.active) return
      if ((r.kind === 'video' || r.kind === 'audio') && Number.isFinite(r.jitter))
        metric[r.kind + 'JitterMs'] = Math.round(r.jitter * 10000) / 10
      if (r.kind === 'video') {
        if (avTest) {
          Object.assign(metric, presentation.stats)
          metric.videoLost = r.packetsLost
        }
        const { buffer, minimum, target, decode } = videoTimes(r)
        if (buffer !== undefined) metric.videoBufferMs = buffer
        if (minimum !== undefined) metric.videoMinimumMs = minimum
        if (target !== undefined) metric.videoTargetMs = target
        if (decode !== undefined) metric.decodeMs = decode
      } else if (r.kind === 'audio') {
        if (
          (!avTest || listenTest) &&
          soundActive &&
          remoteAudio &&
          r.packetsReceived > lastAudioPackets
        )
          sound(remoteAudio)
        if (soundActive && remoteAudio && !avTest && Number.isFinite(r.audioLevel)) {
          const quiet = 'No sound detected from the source'
          if (r.audioLevel > 0.001) {
            lastSignal = performance.now()
            if (message === quiet) notice('')
          } else if (!message && performance.now() - lastSignal > 6000) notice(quiet)
        }
        lastAudioPackets = r.packetsReceived
        if (Number.isFinite(r.concealmentEvents)) metric.audioConcealments = r.concealmentEvents
        if (Number.isFinite(r.packetsLost)) metric.audioLost = r.packetsLost
        const { buffer, target } = audioTimes(r)
        if (buffer !== undefined) metric.audioBufferMs = buffer
        if (target !== undefined) metric.audioTargetMs = target
      }
    }
    if (r.kind === 'audio' && r.type === (sender ? 'outbound-rtp' : 'inbound-rtp'))
      metric.audioPackets = r.packetsReceived ?? r.packetsSent ?? 0
    if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated)
      metric.rtt = Math.round(1000 * r.currentRoundTripTime)
    if (r.type !== (sender ? 'outbound-rtp' : 'inbound-rtp') || r.kind !== 'video') return
    const bytes = r.bytesSent ?? r.bytesReceived
    metric.mbps = prevTime
      ? +(((bytes - prevBytes) * 0.008) / (r.timestamp - prevTime)).toFixed(2)
      : 0
    prevTime = r.timestamp
    prevBytes = bytes
    metric.fps = r.framesPerSecond ?? 0
    metric.frames = r.framesDecoded ?? r.framesEncoded ?? 0
    metric.size = (r.frameWidth ?? 0) + '×' + (r.frameHeight ?? 0)
    metric.codec = report.get(r.codecId)?.mimeType ?? ''
    metric.engine = r.encoderImplementation ?? r.decoderImplementation ?? 'unknown'
    metric.dropped = r.framesDropped ?? 0
    if (!sender && typeof r.freezeCount === 'number') {
      metric.freezes = r.freezeCount
      if (typeof r.totalFreezesDuration === 'number')
        metric.frozenMs = Math.round(1000 * r.totalFreezesDuration)
    }
  })
  if (incomingTab?.active) Object.assign(metric, incomingTab.stats)
  if (outgoingTab?.version) Object.assign(metric, outgoingTab.stats)
  if (canBuffer()) {
    const audioMs = incomingTab?.active ? 0 : soundActive ? Number(metric.audioBufferMs) : NaN
    metric.playoutTargetMs =
      frameRate >= 60
        ? reserve.followSound(Number(metric.fps), audioMs, senderDelay())
        : reserve.sample(
            Number(metric.fps),
            Number(metric.videoJitterMs),
            Number(metric.audioConcealments),
            Number(metric.frozenMs),
            Number(metric.videoBufferMs),
            audioMs,
            senderDelay(),
          )
    metric.requestedAudioMs = reserve.audioTarget
    metric.requestedVideoMs = reserve.videoTarget
  }
  send('metrics', metric)
}, 1000)
function input(a: Action) {
  if (sender || !controlEnabled) return
  // While watching a controllable tab, follow its audio until actual input.
  if (a.type !== 'reset') {
    interactiveUntil = performance.now() + 1500
    if (reserve.videoTarget || reserve.audioTarget) reserve.reset()
  }
  send('input', a)
}
for (const type of ['down', 'move', 'up'] as const)
  video.addEventListener('pointer' + type, (e) => {
    const event = e as PointerEvent
    if (!controlEnabled || !event.isPrimary) return
    // A lost release must not turn the next hover into a drag or consume the next click.
    if (pressedPointer !== undefined && (type === 'down' || (type === 'move' && !event.buttons)))
      resetInput()
    const captured = pressedPointer === event.pointerId && video.hasPointerCapture(event.pointerId)
    const p = viewerPointer(
      type,
      event,
      captured,
      video.getBoundingClientRect(),
      video.videoWidth,
      video.videoHeight,
    )
    if (type === 'up' && pressedPointer === event.pointerId && (!p || event.button < 0))
      return resetInput()
    if (!p) return
    if (type === 'down') {
      video.setPointerCapture(event.pointerId)
      pressedPointer = event.pointerId
    }
    if (type === 'up') pressedPointer = undefined
    input({ ...p, type, button: type === 'move' ? 0 : event.button })
  })
video.onwheel = (e) => {
  e.preventDefault()
  if (pressedPointer !== undefined && !e.buttons) resetInput()
  const p = locate(
    { x: e.clientX, y: e.clientY },
    video.getBoundingClientRect(),
    video.videoWidth,
    video.videoHeight,
  )
  if (p) input({ ...p, type: 'wheel', dx: e.deltaX, dy: e.deltaY })
}
video.oncontextmenu = (e) => e.preventDefault()
const keyboard = new KeyState()
function resetInput() {
  pressedPointer = undefined
  keyboard.reset()
  input({ type: 'reset' })
}
window.onblur = video.onpointercancel = resetInput
video.onlostpointercapture = (event) => {
  if (pressedPointer === event.pointerId) resetInput()
}
window.onkeydown = window.onkeyup = (e) => {
  if (e.code === 'F12' && e.shiftKey && e.ctrlKey) {
    stop()
    return
  }
  if (
    !controlEnabled ||
    e.target instanceof HTMLSelectElement ||
    e.target instanceof HTMLButtonElement
  )
    return
  e.preventDefault()
  keyboard.handle(e, input)
}
send('ready')
