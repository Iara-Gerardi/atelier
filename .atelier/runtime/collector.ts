/**
 * Collects the signals of one frame document and posts a fresh diagnosis to
 * the shell whenever it changes. The diagnosis is also readable in the
 * document as `window.__atelier.diagnosis()` (used by coverage capture).
 */
import { classifyOutcome, collectDomSignals, type Diagnosis, type OutcomeSignals } from './diagnose'
import { postToHost } from './bridge'
import type { ErrorSource, SerializedError } from './protocol'
import type { NetworkRuntime } from './network'

const QUIET_MS = 150
const THROTTLE_MS = 120
const RECHECK_FOR_MS = 5000

export class SignalCollector {
  readonly errors: OutcomeSignals['errors'] = []
  readonly asyncComponents = new Set<string>()
  readonly navigations: string[] = []
  network: NetworkRuntime | null = null
  private rendered = false
  private lastMutation = performance.now()
  private timer: ReturnType<typeof setTimeout> | undefined
  private last = ''
  private lastTrigger = 0
  private observer: MutationObserver | null = null

  record(source: ErrorSource, error: SerializedError): void {
    if (this.errors.length > 50) return
    const duplicate = this.errors.some(entry => entry.error.message === error.message && entry.source === source)
    if (!duplicate) this.errors.push({ source, error })
    postToHost({ type: 'error', source, error })
    this.schedule()
  }

  asyncComponent(name: string): void {
    if (this.asyncComponents.has(name)) return
    this.asyncComponents.add(name)
    this.schedule()
  }

  navigation(href: string): void {
    this.navigations.push(href)
    this.schedule()
  }

  /** Start watching the DOM once React has committed the first render. */
  started(): void {
    if (this.rendered) return
    this.rendered = true
    this.observer = new MutationObserver(() => {
      this.lastMutation = performance.now()
      this.schedule()
    })
    this.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    document.addEventListener('load', () => this.schedule(), true)
    document.addEventListener('error', () => this.schedule(), true)
    this.schedule()
  }

  signals(): OutcomeSignals {
    const gate = this.network?.gate
    const inFlight = this.network?.inFlight() ?? 0
    return {
      errors: this.errors,
      asyncComponents: [...this.asyncComponents],
      network: { blocked: gate ? [...gate.blocked] : [], storms: gate ? [...gate.storms] : [], inFlight },
      navigations: this.navigations,
      dom: this.rendered && document.body ? collectDomSignals(document) : null,
      quiet: this.rendered && inFlight === 0 && performance.now() - this.lastMutation >= QUIET_MS,
    }
  }

  diagnosis(): Diagnosis {
    return classifyOutcome(this.signals())
  }

  /** Throttled: continuous mutations (animations) re-diagnose at most every THROTTLE_MS. */
  schedule(): void {
    this.lastTrigger = performance.now()
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => this.flush(), THROTTLE_MS)
  }

  private flush(): void {
    this.timer = undefined
    const diagnosis = this.diagnosis()
    const key = JSON.stringify(diagnosis)
    if (key !== this.last) {
      this.last = key
      postToHost({ type: 'diagnosis', diagnosis })
    }
    // Re-check until the DOM has been quiet long enough to call the result
    // settled, but stop polling a few seconds after the last real change
    // (a pending mock keeps a frame waiting on purpose).
    if (!diagnosis.settled && this.rendered && performance.now() - this.lastTrigger < RECHECK_FOR_MS) {
      this.timer = setTimeout(() => this.flush(), QUIET_MS)
    }
  }
}
