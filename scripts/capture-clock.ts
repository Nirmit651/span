// Deliver 10 ms blocks in bursts after warmup. Holding blocks 368 through
// 399 in each four-second cycle creates a 340 ms gap between stereo packets.
export function dueCaptureBlocks(tick: number) {
  if (tick <= 400) return tick
  if (tick % 400 > 367) return tick - (tick % 400) + 367
  return tick - Math.max(0, (tick % 40) - 33)
}
