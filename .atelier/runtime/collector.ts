/**
 * Collects the signals of one frame document and posts a fresh diagnosis to
 * the shell whenever it changes. The diagnosis is also readable in the
 * document as `window.__atelier.diagnosis()` (used by coverage capture).
 *
 * Settling (A6): a document is settled when React has rendered, the DOM has
 * been quiet for QUIET_MS, no mocked request is in flight, no Suspense
 * fallback shows, images are decoded, fonts are loaded, the state's `ready`
 * signal holds and its scenario steps have run. Live frames, overview
 * captures and coverage use this same definition.
 */
import { classifyOutcome, collectDomSignals, type Diagnosis, type OutcomeSignals } from './diagnose'
import { postToHost } from './bridge'
import type { ErrorSource, SerializedError } from './protocol'
import type { NetworkRuntime } from './network'
import type { ScenarioRun } from './scenario'
import { nativeTimers, pendingTimers } from './timers'

const QUIET_MS = 150
const THROTTLE_MS = 120
const RECHECK_FOR_MS = 5000

export type ReadySignal = string | ((document: Document) => boolean)

function inViewport(element: Element): boolean {
  const rect = element.getBoundingClientRect()
  return rect.bottom >= 0 && rect.right >= 0 && rect.top <= innerHeight && rect.left <= innerWidth
}

/** Work besides network and Suspense that keeps the document from settling. */
export function pendingWork(doc: Document, ready: ReadySignal | undefined): string[] {
  const pending: string[] = []
  const images = [...doc.images].filter((image) =>
    !image.complete && (image.currentSrc || image.getAttribute('src')) && (image.loading !== 'lazy' || inViewport(image)))
  if (images.length) pending.push(`${images.length} image(s) loading`)
  if (doc.fonts?.status === 'loading') pending.push('fonts loading')
  const timers = doc === document ? pendingTimers() : 0
  if (timers) pending.push(`${timers} timer(s) pending`)
  if (ready !== undefined) {
    let ok = false
    try {
      ok = typeof ready === 'string' ? Boolean(doc.querySelector(ready)) : Boolean(ready(doc))
    } catch {
      ok = false
    }
    if (!ok) pending.push(`ready signal not met${typeof ready === 'string' ? ` (${ready})` : ''}`)
  }
  return pending
}

export class SignalCollector {
  readonly errors: OutcomeSignals['errors'] = []
  readonly asyncComponents = new Set<string>()
  readonly navigations: string[] = []
  network: NetworkRuntime | null = null
  /** `ComponentState.ready` of the rendered state. */
  ready: ReadySignal | undefined
  scenario: ScenarioRun | null = null
  private rendered = false
  private lastMutation = performance.now()
  private timer: number | undefined
  private last = ''
  private lastTrigger = 0
  private observer: MutationObserver | null = null
  private readonly listeners = new Set<(diagnosis: Diagnosis) => void>()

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
    this.lastMutation = performance.now()
    this.observer = new MutationObserver(() => {
      this.lastMutation = performance.now()
      this.schedule()
    })
    this.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    document.addEventListener('load', () => this.schedule(), true)
    document.addEventListener('error', () => this.schedule(), true)
    void document.fonts?.ready.then(() => this.schedule())
    this.schedule()
  }

  /** Quiet apart from the scenario: what scenario steps wait for between clicks. */
  private documentQuiet(): boolean {
    if (!this.rendered || !document.body) return false
    if ((this.network?.inFlight() ?? 0) > 0) return false
    if (performance.now() - this.lastMutation < QUIET_MS) return false
    if (document.querySelector('[data-atelier-suspense-fallback]')) return false
    return pendingWork(document, this.ready).length === 0
  }

  /** Resolves when the document is quiet, or after `maxMs` regardless. */
  waitQuiet(maxMs = 4000): Promise<void> {
    const started = performance.now()
    return new Promise((resolve) => {
      const check = () => {
        if (this.documentQuiet() || performance.now() - started > maxMs) resolve()
        else nativeTimers.setTimeout(check, 50)
      }
      check()
    })
  }

  signals(): OutcomeSignals {
    const gate = this.network?.gate
    const inFlight = this.network?.inFlight() ?? 0
    const scenario = this.scenario?.signal()
    return {
      errors: this.errors,
      asyncComponents: [...this.asyncComponents],
      network: { blocked: gate ? [...gate.blocked] : [], storms: gate ? [...gate.storms] : [], inFlight, held: this.network?.held() ?? 0 },
      navigations: this.navigations,
      dom: this.rendered && document.body ? collectDomSignals(document) : null,
      pending: this.rendered ? pendingWork(document, this.ready) : [],
      scenario,
      quiet: this.documentQuiet() && scenario?.status !== 'running',
    }
  }

  diagnosis(): Diagnosis {
    return classifyOutcome(this.signals())
  }

  /** Called with every new diagnosis (the capture mode waits on it). */
  onDiagnosis(listener: (diagnosis: Diagnosis) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Throttled: continuous mutations (animations) re-diagnose at most every THROTTLE_MS. */
  schedule(): void {
    this.lastTrigger = performance.now()
    if (this.timer !== undefined) return
    this.timer = nativeTimers.setTimeout(() => this.flush(), THROTTLE_MS)
  }

  private flush(): void {
    this.timer = undefined
    const diagnosis = this.diagnosis()
    const key = JSON.stringify(diagnosis)
    if (key !== this.last) {
      this.last = key
      postToHost({ type: 'diagnosis', diagnosis })
      for (const listener of this.listeners) listener(diagnosis)
    }
    // Re-check until the DOM has been quiet long enough to call the result
    // settled, but stop polling a few seconds after the last real change
    // (a pending mock keeps a frame waiting on purpose).
    if (!diagnosis.settled && this.rendered && performance.now() - this.lastTrigger < RECHECK_FOR_MS) {
      this.timer = nativeTimers.setTimeout(() => this.flush(), QUIET_MS)
    }
  }
}
