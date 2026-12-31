// Deliver 10 ms blocks. After four seconds, hold six back until each 400 ms boundary.
export function dueCaptureBlocks(tick: number) {
  return tick <= 400 ? tick : tick - Math.max(0, (tick % 40) - 33)
}
