/**
 * Heartbeat watchdog for a frame document (A22). The shell pings every
 * `intervalMs`; if no pong arrived for `timeoutMs` the frame is reported
 * unresponsive, and responsive again on the next pong.
 *
 * Same-origin frame documents share the shell's main thread, so a CPU hang in
 * a frame also freezes the shell and the watchdog only notices afterwards.
 * Serve frames from another site (`VITE_ATELIER_FRAME_ORIGIN`, see README)
 * to give them their own process; then the watchdog fires during the hang.
 */
export interface WatchdogOptions {
  intervalMs?: number
  timeoutMs?: number
  now?: () => number
  send: (seq: number) => void
  onChange: (responsive: boolean) => void
}

export interface Watchdog {
  /** Run one check and send the next ping (called by the interval; exposed for tests). */
  tick(): void
  pong(seq: number): void
  start(): void
  stop(): void
  responsive(): boolean
}

export function createWatchdog(options: WatchdogOptions): Watchdog {
  const intervalMs = options.intervalMs ?? 1000
  const timeoutMs = options.timeoutMs ?? 3000
  const now = options.now ?? (() => Date.now())
  let seq = 0
  let lastPong = now()
  let healthy = true
  let timer: ReturnType<typeof setInterval> | undefined

  return {
    tick() {
      if (healthy && now() - lastPong > timeoutMs) {
        healthy = false
        options.onChange(false)
      }
      options.send(++seq)
    },
    pong() {
      lastPong = now()
      if (!healthy) {
        healthy = true
        options.onChange(true)
      }
    },
    start() {
      lastPong = now()
      if (timer === undefined) timer = setInterval(() => this.tick(), intervalMs)
    },
    stop() {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    },
    responsive: () => healthy,
  }
}
