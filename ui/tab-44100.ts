// One 20 ms stereo block. Convert 44.1 kHz to 48 kHz without running a
// second audio clock. The 160 fractional phases repeat six times per block.
const taps = 32
const weights = Array.from({ length: 160 }, (_, phase) => {
  const row = new Float64Array(taps)
  let sum = 0
  for (let k = 0; k < taps; k++) {
    const x = Math.PI * (k - 15 - phase / 160)
    const window = 0.42 + 0.5 * Math.cos(x / 16) + 0.08 * Math.cos(x / 8)
    row[k] = window * (x ? Math.sin(x) / x : 1)
    sum += row[k]
  }
  return row.map((w) => w / sum)
})

export function tab44100(output: Int16Array) {
  const history = 2 * (taps - 1)
  const samples = new Int16Array(history + 2 * 882)
  const input = samples.subarray(history)
  const pcm = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v)))
  return {
    input,
    convert() {
      for (let i = 0; i < 960; i++) {
        const position = i * 147
        const filter = weights[position % 160]
        let offset = 2 * Math.floor(position / 160)
        let left = 0,
          right = 0
        for (const w of filter) {
          left += samples[offset++] * w
          right += samples[offset++] * w
        }
        output[2 * i] = pcm(left)
        output[2 * i + 1] = pcm(right)
      }
      // Retain the filter tail across packet boundaries, separately per tab.
      samples.copyWithin(0, input.length)
    },
  }
}
