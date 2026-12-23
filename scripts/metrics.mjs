// Measure the last minute before the fixture changes color. Ignore setup output.
import { createInterface } from 'node:readline'

const samples = []
for await (const line of createInterface({ input: process.stdin })) {
  if (line.includes('Verified movement in peer video')) break
  if (!line.startsWith('{')) continue
  const row = JSON.parse(line)
  if (row.frames > 10 && row.response === 0 && row.pattern >= 0) samples.push(row)
}
if (samples.length < 65) throw Error('Need five warm-up samples and 60 measurement samples')
const rows = samples.slice(-60)
const summary = {}
for (const field of ['fps', 'captureToDisplay', 'rtt', 'mbps', 'cpu', 'mb']) {
  const values = rows
    .map((row) => row[field])
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const n = values.length
  if (!n) continue
  summary[field] = {
    n,
    median: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    p95: values[Math.ceil(n * 0.95) - 1],
  }
}
console.log(
  JSON.stringify(
    {
      resolutions: [...new Set(rows.map((row) => row.size))],
      codecs: [...new Set(rows.map((row) => row.codec))],
      cumulativeFrames: rows.at(-1).frames,
      cumulativeDrops: rows.at(-1).dropped,
      summary,
    },
    null,
    2,
  ),
)
