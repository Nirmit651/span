// Measure the last minute before the fixture changes color. Ignore setup output.
import { createInterface } from 'node:readline'

const samples = [],
  offsets = []
for await (const line of createInterface({ input: process.stdin })) {
  if (line.includes('Verified movement in peer video')) break
  const marker = /^Decoded marker \d+ audio minus video \(ms\) (-?\d+)$/.exec(line)
  if (marker) offsets.push(Number(marker[1]))
  if (!line.startsWith('{')) continue
  const row = JSON.parse(line)
  if (row.frames > 10 && row.response === 0 && row.pattern >= 0) samples.push(row)
}
if (samples.length < 65) throw Error('Need five warm-up samples and 60 measurement samples')
const rows = samples.slice(-60)
function stats(input) {
  const values = input.filter(Number.isFinite).sort((a, b) => a - b)
  const n = values.length
  if (!n) return
  return {
    n,
    median: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    p95: values[Math.ceil(n * 0.95) - 1],
  }
}
const summary = {}
for (const field of [
  'fps',
  'captureToDisplay',
  'rtt',
  'mbps',
  'cpu',
  'mb',
  'videoJitterMs',
  'audioJitterMs',
  'videoBufferMs',
  'videoMinimumMs',
  'videoTargetMs',
  'decodeMs',
  'audioBufferMs',
])
  summary[field] = stats(rows.map((row) => row[field]))
if (offsets.length) {
  summary.audioMinusVideoMs = {
    ...stats(offsets),
    first: offsets[0],
    last: offsets.at(-1),
    min: Math.min(...offsets),
    max: Math.max(...offsets),
    absoluteP95: stats(offsets.map(Math.abs)).p95,
  }
}
console.log(
  JSON.stringify(
    {
      resolutions: [...new Set(rows.map((row) => row.size))],
      codecs: [...new Set(rows.map((row) => row.codec))],
      cumulativeFrames: rows.at(-1).frames,
      cumulativeDrops: rows.at(-1).dropped,
      cumulativeFreezes: rows.at(-1).freezes,
      cumulativeFrozenMs: rows.at(-1).frozenMs,
      summary,
    },
    null,
    2,
  ),
)
