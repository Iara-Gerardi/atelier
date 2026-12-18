/**
 * Outcome classification (A5): one function decides what a rendered frame
 * document is showing. The live frame runtime calls it with the signals it
 * collected; the overview stage and coverage receipts must call the same
 * function so every surface reports the same kind and text.
 *
 * `classifyOutcome` is pure (no DOM) so it is unit-testable;
 * `collectDomSignals` reads a document and is the only DOM-dependent part.
 */
import type { ErrorSource, SerializedError } from './protocol'

export type OutcomeKind =
  | 'booting'
  | 'ready'
  | 'empty'
  | 'waiting'
  | 'render-error'
  | 'app-error'
  | 'server-only'
  | 'async-component'
  | 'redirect'
  | 'not-found'
  | 'navigation-blocked'
  | 'network-blocked'
  | 'request-storm'
  | 'broken-media'
  | 'scenario-failed'
  | 'timeout'
  | 'unresponsive'

export interface Diagnosis {
  kind: OutcomeKind
  /** One line for badges and cell labels. */
  detail: string
  /** Supporting facts, most important first. */
  evidence: string[]
  /** Guidance for the frame author, when there is a known remedy. */
  hint?: string
  /** No pending work and the DOM has been quiet: the kind is final until the user interacts. */
  settled: boolean
}

export interface DomSignals {
  /** Something in `body` (portals included) has a box or text. */
  visible: boolean
  /** Texts of `[role=alert]` elements rendered by the app. */
  alerts: string[]
  /** Images that finished loading without pixels, and videos with a media error. */
  brokenMedia: string[]
  /** The root Suspense boundary is showing its fallback. */
  suspended: boolean
}

export interface OutcomeSignals {
  errors: { source: ErrorSource; error: SerializedError }[]
  /** Component names React reported as async Client Components. */
  asyncComponents: string[]
  network: {
    /** `METHOD url` of requests the runtime blocked. */
    blocked: string[]
    /** `METHOD url` keys the storm guard or the request cap stopped. */
    storms: string[]
    /** Mocked requests that will settle (delayed responses). */
    inFlight: number
    /** Requests a `pending: true` mock holds forever on purpose (loading states). */
    held?: number
  }
  /**
   * Work the document is still doing besides network and Suspense: images
   * decoding, fonts loading, an explicit `ready` signal not met yet, scenario
   * steps running. While non-empty the frame is waiting, not settled.
   */
  pending?: string[]
  /** Result of the state's scenario (steps and checks), when it has one. */
  scenario?: ScenarioSignal
  /** Hrefs of navigations the frame attempted (all of them are kept inside the workbench). */
  navigations: string[]
  dom: DomSignals | null
  /** The DOM has been quiet and nothing is in flight. */
  quiet: boolean
}

export interface ScenarioCheck {
  label: string
  ok: boolean
  /** Not evaluated in a single document (e.g. `differs`). */
  skipped?: boolean
  detail?: string
}

export interface ScenarioSignal {
  status: 'running' | 'passed' | 'failed'
  checks: ScenarioCheck[]
  /** A passing check expects an alert: `role=alert` output is the intended state, not an app error. */
  expectsAlert: boolean
}

export const REDIRECT_DIGEST = 'ATELIER_REDIRECT'
export const NOT_FOUND_DIGEST = 'ATELIER_NOT_FOUND'
export const SERVER_ONLY_DIGEST = 'ATELIER_SERVER_ONLY'

const SERVER_ONLY_MESSAGE = /server-only|cannot be imported from a Client Component|only works in a Server Component|next\/headers/i
/** React's message for async Client Components (logged, or thrown after repeated suspensions). */
export const ASYNC_COMPONENT = /^(.*?) is an async Client Component/
const RENDER_SOURCES: ErrorSource[] = ['render', 'uncaught', 'module']

export const KIND_LABELS: Record<OutcomeKind, string> = {
  booting: 'Starting',
  ready: 'Ready',
  empty: 'No visible output',
  waiting: 'Waiting',
  'render-error': 'Render error',
  'app-error': 'App error',
  'server-only': 'Server-only code',
  'async-component': 'Async component',
  redirect: 'Redirect',
  'not-found': 'Not found',
  'navigation-blocked': 'Navigation blocked',
  'network-blocked': 'Network blocked',
  'request-storm': 'Request storm',
  'broken-media': 'Broken media',
  'scenario-failed': 'Scenario check failed',
  timeout: 'Timed out',
  unresponsive: 'Unresponsive',
}

const HINTS: Partial<Record<OutcomeKind, string>> = {
  'async-component':
    'React cannot render async components in the browser and re-invokes them in a loop. Frame the presentational (client) component and pass it the data the server component would fetch.',
  'server-only':
    'This frame reaches server-only code. Mock that module under atelier/mocks/ (same path as the real import), or frame a client child that receives the resolved value as props.',
  'request-storm':
    'The frame kept requesting the same URL, so the runtime stopped answering. Usually an async component or an effect without stable dependencies.',
  'network-blocked':
    'Unmocked requests are blocked so previews never reach a backend. Declare a response in the state\'s `network`, the frame\'s `meta.network`, or atelier/network.ts.',
  'broken-media':
    'An image or video failed to load. Use a URL served by the preview (public/) or a data URL in the frame fixtures.',
  'render-error':
    'If the component calls a server action or hook, add a mock under atelier/mocks/ with the same exports.',
  'scenario-failed':
    'A step or check of the state\'s scenario failed: the element it looks for is missing or the expected text is not shown. Check the props, context and network responses of the state, or update the scenario.',
  empty:
    'Nothing is visible. This can be an intentionally closed state, a provider without UI, or missing input data.',
}

function digestOf(error: SerializedError): { kind: 'redirect' | 'not-found' | 'server-only'; value: string } | null {
  const digest = error.digest ?? ''
  if (digest.startsWith(REDIRECT_DIGEST)) return { kind: 'redirect', value: digest.slice(REDIRECT_DIGEST.length + 1) }
  if (digest.startsWith(NOT_FOUND_DIGEST)) return { kind: 'not-found', value: '' }
  if (digest.startsWith(SERVER_ONLY_DIGEST)) return { kind: 'server-only', value: digest.slice(SERVER_ONLY_DIGEST.length + 1) }
  return null
}

function more(list: readonly string[]): string {
  return list.length > 1 ? ` (+${list.length - 1} more)` : ''
}

function result(kind: OutcomeKind, detail: string, evidence: string[], settled: boolean): Diagnosis {
  const hint = HINTS[kind]
  return hint ? { kind, detail, evidence, hint, settled } : { kind, detail, evidence, settled }
}

/** Decide the outcome of a frame from what its document reported. */
export function classifyOutcome(signals: OutcomeSignals): Diagnosis {
  const evidence: string[] = []
  for (const { source, error } of signals.errors) evidence.push(`${source}: ${error.message}`)
  for (const name of signals.asyncComponents) evidence.push(`async component: ${name}`)
  for (const key of signals.network.storms) evidence.push(`request storm: ${key}`)
  for (const key of signals.network.blocked) evidence.push(`blocked: ${key}`)
  for (const href of signals.navigations) evidence.push(`navigation blocked: ${href}`)
  for (const text of signals.dom?.alerts ?? []) evidence.push(`alert: ${text}`)
  for (const src of signals.dom?.brokenMedia ?? []) evidence.push(`broken media: ${src}`)
  for (const check of signals.scenario?.checks ?? []) {
    if (!check.skipped) evidence.push(`scenario ${check.ok ? 'passed' : 'failed'}: ${check.label}${check.detail ? ` (${check.detail})` : ''}`)
  }
  for (const reason of signals.pending ?? []) evidence.push(`pending: ${reason}`)
  const held = signals.network.held ?? 0
  if (held) evidence.push(`${held} request(s) held by a pending mock`)
  const settled = signals.quiet

  for (const { error } of signals.errors) {
    const control = digestOf(error)
    if (control?.kind === 'redirect') return result('redirect', `redirect(${JSON.stringify(control.value)})`, evidence, true)
    if (control?.kind === 'not-found') return result('not-found', 'notFound() was called', evidence, true)
  }
  const asyncNames = [...signals.asyncComponents]
  for (const { error } of signals.errors) {
    const match = ASYNC_COMPONENT.exec(error.message)
    if (match && !asyncNames.length) asyncNames.push(match[1] || 'A component')
  }
  if (asyncNames.length) {
    return result('async-component', `${asyncNames[0]} is an async component${more(asyncNames)}`, evidence, true)
  }
  for (const { error } of signals.errors) {
    const control = digestOf(error)
    if (control?.kind === 'server-only') return result('server-only', `${control.value || 'A server-only API'} is not available in the browser`, evidence, true)
  }
  const renderErrors = signals.errors.filter(entry => RENDER_SOURCES.includes(entry.source))
  if (renderErrors.some(entry => SERVER_ONLY_MESSAGE.test(entry.error.message))) {
    return result('server-only', renderErrors.find(entry => SERVER_ONLY_MESSAGE.test(entry.error.message))!.error.message, evidence, true)
  }
  if (renderErrors.length) return result('render-error', renderErrors[0].error.message, evidence, true)
  if (signals.network.storms.length) {
    return result('request-storm', `Stopped ${signals.network.storms[0]}${more(signals.network.storms)}`, evidence, true)
  }
  if (signals.network.blocked.length) {
    return result('network-blocked', `Blocked ${signals.network.blocked[0]}${more(signals.network.blocked)}`, evidence, settled)
  }
  const lateErrors = signals.errors.filter(entry => entry.source === 'window' || entry.source === 'rejection')
  if (lateErrors.length) return result('render-error', `Uncaught: ${lateErrors[0].error.message}`, evidence, settled)
  const scenario = signals.scenario
  if (scenario?.status === 'failed') {
    const failed = scenario.checks.filter(check => !check.ok && !check.skipped)
    const first = failed[0]
    return result('scenario-failed', first ? `${first.label}${first.detail ? `: ${first.detail}` : ''}${more(failed.map(check => check.label))}` : 'A scenario step failed', evidence, settled)
  }
  if (signals.navigations.length) {
    return result('navigation-blocked', `Navigation to ${signals.navigations.at(-1)} kept in the workbench`, evidence, settled)
  }
  const dom = signals.dom
  if (!dom) return result('booting', 'Rendering…', evidence, false)
  const alertExpected = scenario?.status === 'passed' && scenario.expectsAlert
  if (dom.alerts.length && !alertExpected) return result('app-error', dom.alerts[0], evidence, settled)
  if (dom.brokenMedia.length) return result('broken-media', `Failed to load ${dom.brokenMedia[0]}${more(dom.brokenMedia)}`, evidence, settled)
  const pending = signals.pending ?? []
  if (dom.suspended || signals.network.inFlight > 0 || pending.length || scenario?.status === 'running') {
    const what = dom.suspended ? 'Suspense fallback is showing'
      : signals.network.inFlight > 0 ? `${signals.network.inFlight} mocked request(s) in flight`
        : scenario?.status === 'running' ? 'Running scenario steps' : pending[0]
    return result('waiting', what, evidence, false)
  }
  // A `pending: true` mock is the author's loading state: waiting on purpose, and final.
  if (held) return result('waiting', `${held} request(s) held pending by a mock (loading state)`, evidence, settled)
  if (!dom.visible) return result('empty', KIND_LABELS.empty, evidence, settled)
  return result('ready', KIND_LABELS.ready, evidence, settled)
}

/** Kinds that mean the frame did not render what its author intended. */
export function isProblem(kind: OutcomeKind): boolean {
  return !['ready', 'empty', 'waiting', 'booting', 'navigation-blocked'].includes(kind)
}

const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE'])

/**
 * Read the DOM part of the signals from a frame document. Looks at the whole
 * `body`, so portals and top-layer dialogs count as visible output.
 * Elements marked `data-atelier-ui` (Atelier's own in-frame UI) are ignored
 * for alerts.
 */
export function collectDomSignals(doc: Document): DomSignals {
  const body = doc.body
  const view = doc.defaultView
  let visible = false
  if (body && view) {
    visible = Boolean(body.innerText?.trim())
    if (!visible) {
      for (const element of body.querySelectorAll('*')) {
        if (IGNORED_TAGS.has(element.tagName) || element.closest('[data-atelier-ignore]')) continue
        // The frame document's own root container always has a box; only its content counts.
        if (element.id === 'root' && element.parentElement === body) continue
        const rect = element.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        const style = view.getComputedStyle(element)
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
        visible = true
        break
      }
    }
  }
  const alerts = body
    ? [...body.querySelectorAll('[role=alert]')]
      .filter(element => !element.closest('[data-atelier-ui]'))
      .map(element => (element as HTMLElement).innerText?.trim() || element.textContent?.trim() || '')
      .filter(Boolean)
      .map(text => text.slice(0, 160))
    : []
  const brokenMedia: string[] = []
  for (const image of doc.images) {
    const src = image.currentSrc || image.getAttribute('src') || ''
    if (src && image.complete && image.naturalWidth === 0) brokenMedia.push(src.slice(0, 200))
  }
  for (const video of doc.querySelectorAll('video')) {
    if (video.error) brokenMedia.push((video.currentSrc || video.getAttribute('src') || 'video').slice(0, 200))
  }
  const suspended = Boolean(doc.querySelector('[data-atelier-suspense-fallback]'))
  return { visible, alerts, brokenMedia, suspended }
}
