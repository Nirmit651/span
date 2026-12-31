import { availableParallelism, cpus, totalmem } from 'node:os'

export const MAX_WINDOWS = 5
// Preserve single-window playback. Share the encode/decode budget across
// both directions and reduce it only under sustained load on either peer.
export function videoRate(count: number, busy: boolean) {
  if (count <= 1) return 60
  return Math.max(15, Math.min(60, Math.floor((busy ? 60 : 120) / count)))
}
// Starting budgets, not GPU benchmarks. Leave headroom for native work and
// round RAM to a whole GiB because Windows reserves part of installed memory.
export function hardwareLimit(threads = availableParallelism(), bytes = totalmem()) {
  const gib = Math.round(bytes / 2 ** 30)
  if (threads >= 12 && gib >= 24) return MAX_WINDOWS
  if (threads >= 8 && gib >= 16) return 4
  if (threads >= 6 && gib >= 12) return 3
  return 2
}
export function validLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= MAX_WINDOWS
}

export function cpuTotals() {
  let idle = 0,
    total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.idle + times.irq + times.nice + times.sys + times.user
  }
  return { idle, total }
}

// Only gate new shares. Returning windows is always allowed. Use hysteresis
// so a short burst while a browser opens cannot flap the sharing controls.
export class LoadGuard {
  private previous?: ReturnType<typeof cpuTotals>
  private consecutive = 0
  busy = false
  sample(now = cpuTotals(), thermal = 'unknown', speed = 100) {
    const last = this.previous
    this.previous = now
    // An OS throttle can lower reported utilization even while it limits video.
    if (thermal === 'serious' || thermal === 'critical' || (speed > 0 && speed <= 50)) {
      this.consecutive = 0
      const changed = !this.busy
      this.busy = true
      return changed
    }
    if (!last || now.total <= last.total || now.idle < last.idle) return false
    const idle = (now.idle - last.idle) / (now.total - last.total)
    this.consecutive = (this.busy ? idle >= 0.22 : idle <= 0.08) ? this.consecutive + 1 : 0
    if (this.consecutive < 3) return false
    this.busy = !this.busy
    this.consecutive = 0
    return true
  }
}
