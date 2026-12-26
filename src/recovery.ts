// A viewer needs a freshly received picture after restoring or reconnecting.
// Intentional pauses can last indefinitely. A lost connection still has a deadline.
export class MediaRecovery {
  private timer?: ReturnType<typeof setTimeout>
  private connected = false
  private ended = false
  private remoteWaiting = false
  private hidden = false
  private suspended = false
  private after = -Infinity
  waiting = false
  private onWait: (value: boolean) => void
  private onStop: () => void
  constructor(onWait: (value: boolean) => void, onStop: () => void) {
    this.onWait = onWait
    this.onStop = onStop
  }
  change(state: RTCPeerConnectionState, viewer: boolean) {
    if (this.ended) return
    this.connected = state === 'connected'
    if (state === 'closed' || state === 'failed') return this.fail()
    if (state === 'disconnected') this.suspended = true
    if (this.connected && this.suspended) {
      this.suspended = false
      this.after = performance.now()
    }
    this.update()
    if (!viewer && this.connected) this.frame()
  }
  senderInterrupted(value: boolean) {
    if (this.remoteWaiting === value) return
    this.remoteWaiting = value
    if (!value) this.after = performance.now()
    this.update()
  }
  visibility(hidden: boolean) {
    if (this.hidden === hidden) return
    this.hidden = hidden
    if (!hidden) this.after = performance.now()
    this.update()
  }
  private update() {
    if (this.ended) return
    const interrupted = this.remoteWaiting || this.suspended
    if (!this.waiting && (interrupted || this.hidden)) {
      this.waiting = true
      this.onWait(true)
    }
    if (!this.waiting) return
    if (this.hidden && !interrupted) {
      clearTimeout(this.timer)
      this.timer = undefined
    } else this.timer ??= setTimeout(() => this.fail(), 4000)
  }
  frame(receivedAt = performance.now()) {
    if (
      !this.waiting ||
      !this.connected ||
      this.remoteWaiting ||
      this.hidden ||
      this.ended ||
      receivedAt < this.after
    )
      return
    clearTimeout(this.timer)
    this.timer = undefined
    this.waiting = false
    this.onWait(false)
  }
  close() {
    clearTimeout(this.timer)
    this.ended = true
  }
  private fail() {
    if (this.ended) return
    this.close()
    this.onStop()
  }
}
