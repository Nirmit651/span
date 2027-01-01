// Both capture paths deliver interleaved PCM16 at 48 kHz in 20 ms packets.
// Pull on the audio clock so a late renderer tick doesn't split the waveform.
const packet = 960
const reserve = 48 * 92
// This standalone worklet's delay is checked against TAB_DELAY_MS in pcm.test.
const tabReserve = 48 * 360
const capacity = tabReserve + packet * 4
const fade = 48 * 2

class PCM extends AudioWorkletProcessor {
  samples = new Int16Array(2 * capacity)

  constructor() {
    super()
    this.reset()
    this.port.onmessage = ({ data }) => {
      if (data === null || data === 'tab') {
        this.tab = data === 'tab'
        return this.reset()
      }
      const queued = this.end - this.position
      if (queued + packet > this.limit) {
        // Only skip samples that the new packet overwrites. Clearing the queue
        // here turns even a one-sample overflow into a long stretch of silence.
        this.position = this.end + packet - this.limit
      } else if (this.wait === 0) {
        this.low = Math.min(this.low, queued)
        this.high = Math.max(this.high, queued)
        if (++this.count === 50) {
          // Capture jitter can coincide with a delayed batch from the panel.
          // Target the peak fill so a recurring delay doesn't compound it.
          const batched = this.tab && this.high - this.low >= 48 * 48
          const error = this.tab
            ? Math.min(this.low - 48 * 8, this.high - tabReserve)
            : this.low - Math.max(48 * 8, Math.min(this.low, 48 * 32))
          this.rate = 1 + Math.max(batched ? -0.004 : -0.002, Math.min(0.002, error / 48000))
          this.low = capacity
          this.high = 0
          this.count = 0
        }
      }
      this.samples.set(data, 2 * (this.end % capacity))
      this.end += packet
      this.wait = Math.min(this.wait, this.limit - (this.end - this.position))
    }
  }

  reset(wait = this.tab ? tabReserve : reserve) {
    this.limit = this.tab ? capacity : packet * 8
    this.end = this.position = this.count = this.played = this.idle = 0
    this.low = capacity
    this.high = 0
    this.rate = 1
    this.wait = wait
  }

  process(_, [[left, right]]) {
    // Empty output is silence. Keep the RTP clock running across quiet intervals.
    if (!this.end) {
      // A short app tail can play immediately. After a full queue of silence,
      // leave room for the next two capture packets to arrive together.
      if (this.wait < 48 * 32 && (this.idle += left.length) >= this.limit) this.wait = 48 * 32
      return true
    }
    const start = Math.min(this.wait, left.length)
    this.wait -= start
    for (let i = start; i < left.length; i++) {
      const remaining = this.end - this.position
      const frame = Math.floor(this.position)
      const fraction = this.position - frame
      const a = 2 * (frame % capacity)
      const b = frame + 1 < this.end ? (a + 2) % this.samples.length : a
      const s = this.samples
      // The browser can send silence before attaching a tab mid-waveform.
      // Fade the first audible samples, never the joins between packets.
      if (this.played || s[a] || s[a + 1]) this.played++
      const gain = Math.min(1, this.played / fade, remaining / fade) / 32768
      left[i] = gain * (s[a] + fraction * (s[b] - s[a]))
      right[i] = gain * (s[a + 1] + fraction * (s[b + 1] - s[a + 1]))
      this.position += this.rate
      if (this.position >= this.end) {
        this.port.postMessage('drained')
        // A tab can resume with one packet followed by another late batch.
        // Rebuild its reserve. Native app capture can restart on a short tail.
        this.reset(this.tab ? tabReserve : 48 * 8)
        break
      }
    }
    return true
  }
}
registerProcessor('pcm', PCM)
