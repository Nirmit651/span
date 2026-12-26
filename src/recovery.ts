// TLS teardown still ends sharing immediately. Only a transient media interruption
// can recover, and a viewer needs a newly presented picture before accepting input.
export class MediaRecovery {
  private timer?: ReturnType<typeof setTimeout>
  private connected = false
  private ended = false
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
    if (state === 'disconnected' && !this.waiting) {
      this.waiting = true
      this.timer = setTimeout(() => this.fail(), 4000)
      this.onWait(true)
    }
    if (!viewer && this.connected) this.frame()
  }
  frame() {
    if (!this.waiting || !this.connected || this.ended) return
    clearTimeout(this.timer)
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
