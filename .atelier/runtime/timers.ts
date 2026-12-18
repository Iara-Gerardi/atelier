/**
 * Pending-timer tracking (A6). A component that shows its content, or an
 * error, from a `setTimeout` a few hundred milliseconds after mounting looks
 * quiet until the timer fires. The frame runtime counts the short timers
 * project code has scheduled and not yet run, and a document is not settled
 * while any is pending. Long timers (over MAX_TRACKED_MS: polling, idle
 * logouts) and intervals are not counted: they would keep a frame waiting
 * forever.
 *
 * Atelier's own runtime uses `nativeTimers`, captured before the patch, so its
 * polling never counts.
 */
const MAX_TRACKED_MS = 2000

export const nativeTimers = {
  setTimeout: window.setTimeout.bind(window),
  clearTimeout: window.clearTimeout.bind(window),
  setInterval: window.setInterval.bind(window),
  clearInterval: window.clearInterval.bind(window),
}

const pending = new Set<number>()
let onChange: () => void = () => {}

export function installTimers(options: { onChange: () => void }): void {
  onChange = options.onChange
  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    const ms = Number(delay) || 0
    if (ms > MAX_TRACKED_MS || typeof handler !== 'function') return nativeTimers.setTimeout(handler, delay, ...args)
    const id: number = nativeTimers.setTimeout(() => {
      pending.delete(id)
      try {
        ;(handler as (...values: unknown[]) => void)(...args)
      } finally {
        onChange()
      }
    }, ms)
    pending.add(id)
    return id
  }) as typeof window.setTimeout
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined && pending.delete(id)) onChange()
    nativeTimers.clearTimeout(id)
  }) as typeof window.clearTimeout
}

/** Short timers scheduled by project code that have not run yet. */
export function pendingTimers(): number {
  return pending.size
}
