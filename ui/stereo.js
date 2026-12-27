// Output stays silent. Only the worklet's message port receives the selected tab.
class Stereo extends AudioWorkletProcessor {
  frame = new Int16Array(1920)
  offset = 0
  process([input], [output]) {
    for (let i = 0; i < output[0].length; i++) {
      for (let c = 0; c < 2; c++) {
        const value = input[c]?.[i] ?? input[0]?.[i] ?? 0
        this.frame[this.offset++] = Math.max(-1, Math.min(1, value)) * 32767
      }
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer])
        this.frame = new Int16Array(1920)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('stereo', Stereo)
