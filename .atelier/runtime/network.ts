/**
 * Network guard for documents that run project code (A4). Installed before
 * any project module is evaluated. Every `fetch`, `XMLHttpRequest`,
 * `WebSocket`, `EventSource` and `navigator.sendBeacon` call is answered by a
 * declarative mock, blocked, or (only for same-origin GETs, when the project
 * policy allows it) passed to the preview dev server. A storm guard stops
 * runaway request loops and a per-document cap bounds the total.
 */
import type { NetworkMock, NetworkPolicy } from '../registry/types'
import type { NetworkLogEntry } from './protocol'

export interface MockLevels {
  state?: readonly NetworkMock[]
  frame?: readonly NetworkMock[]
  project?: readonly NetworkMock[]
}

export const DEFAULT_POLICY: Required<NetworkPolicy> = {
  unmatched: 'block',
  stormLimit: 20,
  stormWindowMs: 2000,
  maxRequests: 500,
}

// ---------------------------------------------------------------------------
// Matching (pure)
// ---------------------------------------------------------------------------

function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*') {
      if (glob[i + 1] === '*') { source += '.*'; i++ } else source += '[^/]*'
    } else source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp('^' + source + '$')
}

/**
 * Does `pattern` (see `NetworkMock.url`) match `url`? `origin` is the frame
 * document's origin, used for path-only patterns.
 */
export function matchUrl(pattern: string | RegExp, url: URL, origin: string): boolean {
  if (pattern instanceof RegExp) {
    pattern.lastIndex = 0
    return pattern.test(url.href)
  }
  const queryAt = pattern.indexOf('?')
  let base = queryAt === -1 ? pattern : pattern.slice(0, queryAt)
  const query = queryAt === -1 ? '' : pattern.slice(queryAt + 1)
  let target: string
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) {
    target = url.origin + url.pathname
    base = base.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/]+)$/i, '$1/')
  } else {
    if (url.origin !== origin) return false
    target = url.pathname
    if (!base.startsWith('/')) base = '/' + base
  }
  if (!globToRegExp(base).test(target)) return false
  for (const [key, value] of new URLSearchParams(query)) {
    if (value === '*' ? !url.searchParams.has(key) : url.searchParams.get(key) !== value) return false
  }
  return true
}

function methodMatches(mock: NetworkMock, method: string): boolean {
  if (!mock.method) return true
  const methods = typeof mock.method === 'string' ? [mock.method] : mock.method
  return methods.some(item => item.toUpperCase() === method)
}

/** First mock that answers the request: state mocks, then frame, then project. */
export function findMock(
  levels: MockLevels,
  request: { method: string; url: URL },
  origin: string,
  used: ReadonlySet<NetworkMock> = new Set(),
): NetworkMock | undefined {
  for (const list of [levels.state, levels.frame, levels.project]) {
    for (const mock of list ?? []) {
      if (mock.once && used.has(mock)) continue
      if (methodMatches(mock, request.method) && matchUrl(mock.url, request.url, origin)) return mock
    }
  }
  return undefined
}

/** Display key of a request: `GET /path` for same-origin, `GET https://host/path` otherwise. Query dropped. */
export function requestKey(method: string, url: URL, origin: string): string {
  return `${method} ${url.origin === origin ? url.pathname : url.origin + url.pathname}`
}

export type Decision =
  | { type: 'mock'; mock: NetworkMock }
  | { type: 'blocked' }
  | { type: 'passthrough' }
  | { type: 'storm' }
  | { type: 'cap' }

/**
 * Request accounting and policy, independent of the browser APIs so it can be
 * unit-tested with a fake clock.
 */
export class NetworkGate {
  levels: MockLevels = {}
  policy: Required<NetworkPolicy> = { ...DEFAULT_POLICY }
  readonly used = new Set<NetworkMock>()
  readonly blocked = new Set<string>()
  readonly storms = new Set<string>()
  private readonly times = new Map<string, number[]>()
  private readonly counts = new Map<string, number>()
  private total = 0

  constructor(private readonly origin: string, private readonly now: () => number = () => Date.now()) {}

  count(key: string): number {
    return this.counts.get(key) ?? 0
  }

  decide(method: string, url: URL): Decision {
    const key = requestKey(method, url, this.origin)
    this.counts.set(key, this.count(key) + 1)
    this.total++
    if (this.total > this.policy.maxRequests) {
      this.storms.add(`${key} (cap of ${this.policy.maxRequests} requests reached)`)
      return { type: 'cap' }
    }
    const now = this.now()
    const recent = (this.times.get(key) ?? []).filter(time => now - time < this.policy.stormWindowMs)
    recent.push(now)
    this.times.set(key, recent)
    if (this.storms.has(key) || recent.length > this.policy.stormLimit) {
      this.storms.add(key)
      return { type: 'storm' }
    }
    const mock = findMock(this.levels, { method, url }, this.origin, this.used)
    if (mock) {
      if (mock.once) this.used.add(mock)
      return { type: 'mock', mock }
    }
    const sameOriginGet = url.origin === this.origin && (method === 'GET' || method === 'HEAD')
    if (this.policy.unmatched === 'passthrough-get' && sameOriginGet) return { type: 'passthrough' }
    this.blocked.add(key)
    return { type: 'blocked' }
  }
}

// ---------------------------------------------------------------------------
// Browser installation
// ---------------------------------------------------------------------------

export interface NetworkRuntime {
  gate: NetworkGate
  /** Mocked requests that will settle (delayed responses). */
  inFlight(): number
  /** Requests held forever by a `pending: true` mock (intentional loading states). */
  held(): number
}

function isViteInternal(url: URL, origin: string, accept?: string | null): boolean {
  if (accept?.includes('text/x-vite-ping')) return true
  if (url.origin !== origin) return false
  return /^\/(?:@vite|@fs|@id|@react-refresh|__vite|node_modules\/)/.test(url.pathname)
}

function mockLabel(mock: NetworkMock): string {
  return mock.label ?? String(mock.url)
}

function mockBody(mock: NetworkMock): { body: string | null; headers: Headers; status: number } {
  const headers = new Headers(mock.headers)
  let body = mock.body ?? null
  if (mock.json !== undefined) {
    body = JSON.stringify(mock.json)
    if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  }
  const status = mock.status ?? 200
  if ([101, 204, 205, 304].includes(status)) body = null
  return { body, headers, status }
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}

export function installNetwork(options: {
  report: (entry: NetworkLogEntry) => void
  onChange: () => void
}): NetworkRuntime {
  const origin = location.origin
  const gate = new NetworkGate(origin)
  let inFlight = 0
  let held = 0
  const hold = () => { held++; options.onChange() }
  const track = <T>(promise: Promise<T>): Promise<T> => {
    inFlight++
    options.onChange()
    const done = () => { inFlight--; options.onChange() }
    promise.then(done, done)
    return promise
  }
  function log(transport: NetworkLogEntry['transport'], method: string, url: URL, decision: Decision, status?: number) {
    const result = decision.type === 'mock' ? 'mocked' : decision.type
    options.report({
      at: Date.now(), method, url: url.origin === origin ? url.pathname + url.search : url.href,
      result, transport, status, mock: decision.type === 'mock' ? mockLabel(decision.mock) : undefined,
      count: gate.count(requestKey(method, url, origin)),
    })
    if (decision.type !== 'mock' && decision.type !== 'passthrough') options.onChange()
  }
  function resolve(raw: string | URL): URL | null {
    try { return new URL(String(raw), location.href) } catch { return null }
  }

  // fetch ------------------------------------------------------------------
  const realFetch = window.fetch.bind(window)
  window.fetch = function atelierFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : null
    const url = resolve(request ? request.url : (input as string | URL))
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const accept = new Headers(init?.headers ?? request?.headers).get('accept')
    if (!url || isViteInternal(url, origin, accept)) return realFetch(input, init)
    const decision = gate.decide(method, url)
    const status = decision.type === 'mock' && !decision.mock.error && !decision.mock.pending ? decision.mock.status ?? 200 : undefined
    log('fetch', method, url, decision, status)
    if (decision.type === 'passthrough') return realFetch(input, init)
    if (decision.type === 'storm' || decision.type === 'cap') return new Promise<Response>(() => {})
    if (decision.type === 'blocked') return Promise.reject(new TypeError('Failed to fetch'))
    const mock = decision.mock
    const signal = init?.signal ?? request?.signal
    if (mock.pending) {
      if (signal?.aborted) return Promise.reject(abortError())
      hold()
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => { held--; options.onChange(); reject(abortError()) }, { once: true })
      })
    }
    return track(new Promise<Response>((resolvePromise, reject) => {
      if (signal?.aborted) return reject(abortError())
      const timer = setTimeout(() => {
        if (mock.error === 'network') return reject(new TypeError('Failed to fetch'))
        if (mock.error === 'abort') return reject(abortError())
        const { body, headers, status: code } = mockBody(mock)
        const response = new Response(body, { status: code, headers })
        Object.defineProperty(response, 'url', { value: url.href })
        resolvePromise(response)
      }, mock.delayMs ?? 0)
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(abortError()) }, { once: true })
    }))
  }

  // XMLHttpRequest ---------------------------------------------------------
  type TrackedXhr = XMLHttpRequest & { __atelier?: { method: string; url: URL | null; timer?: ReturnType<typeof setTimeout> } }
  const xhrProto = XMLHttpRequest.prototype
  const realOpen = xhrProto.open
  const realSend = xhrProto.send
  const realAbort = xhrProto.abort
  xhrProto.open = function open(this: TrackedXhr, method: string, url: string | URL, ...rest: unknown[]) {
    this.__atelier = { method: String(method).toUpperCase(), url: resolve(url) }
    return (realOpen as (...args: unknown[]) => void).call(this, method, url, ...rest)
  } as typeof xhrProto.open
  xhrProto.send = function send(this: TrackedXhr, body?: Document | XMLHttpRequestBodyInit | null) {
    const info = this.__atelier
    if (!info?.url || isViteInternal(info.url, origin)) return realSend.call(this, body)
    const decision = gate.decide(info.method, info.url)
    log('xhr', info.method, info.url, decision, decision.type === 'mock' ? decision.mock.status ?? 200 : undefined)
    if (decision.type === 'passthrough') return realSend.call(this, body)
    if (decision.type === 'storm' || decision.type === 'cap') return
    const fire = (...types: string[]) => {
      for (const type of types) this.dispatchEvent(type === 'readystatechange' ? new Event(type) : new ProgressEvent(type))
    }
    const define = (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) Object.defineProperty(this, key, { value, configurable: true })
    }
    if (decision.type === 'blocked' || decision.mock.error) {
      const failure = decision.type === 'mock' && decision.mock.error === 'abort' ? 'abort' : 'error'
      info.timer = setTimeout(() => { define({ readyState: 4, status: 0 }); fire('readystatechange', failure, 'loadend') }, 0)
      return
    }
    const mock = decision.mock
    if (mock.pending) { hold(); return }
    void track(new Promise<void>(done => {
      info.timer = setTimeout(() => {
        const { body, headers, status } = mockBody(mock)
        const text = body ?? ''
        let response: unknown = text
        if (this.responseType === 'json') { try { response = JSON.parse(text) } catch { response = null } }
        const headerText = [...headers].map(([key, value]) => `${key}: ${value}`).join('\r\n')
        define({
          readyState: 4, status, statusText: status === 200 ? 'OK' : '', responseText: text, response,
          responseURL: info.url!.href,
          getResponseHeader: (name: string) => headers.get(name),
          getAllResponseHeaders: () => headerText,
        })
        fire('readystatechange', 'load', 'loadend')
        done()
      }, mock.delayMs ?? 0)
    }))
  }
  xhrProto.abort = function abort(this: TrackedXhr) {
    if (this.__atelier?.timer) clearTimeout(this.__atelier.timer)
    return realAbort.call(this)
  }

  // WebSocket / EventSource -----------------------------------------------
  // Proxies keep the real constructors' statics (OPEN, CLOSED, …); the Vite
  // HMR socket (`vite-*` protocols) and passthrough sockets stay real.
  const RealWebSocket = window.WebSocket
  window.WebSocket = new Proxy(RealWebSocket, {
    construct(target, args: [string | URL, (string | string[])?]) {
      const [raw, protocols] = args
      const list = protocols === undefined ? [] : typeof protocols === 'string' ? [protocols] : protocols
      if (list.some(item => item.startsWith('vite-'))) return new target(raw, protocols)
      const url = resolve(raw) ?? new URL(location.href)
      const decision = gate.decide('GET', url)
      log('websocket', 'GET', url, decision)
      if (decision.type === 'passthrough') return new target(raw, protocols)
      return new ScriptedSocket(url.href, 'websocket', decision) as unknown as WebSocket
    },
  })
  if ('EventSource' in window) {
    window.EventSource = new Proxy(window.EventSource, {
      construct(_target, args: [string | URL, EventSourceInit?]) {
        const url = resolve(args[0]) ?? new URL(location.href)
        const decision = gate.decide('GET', url)
        log('eventsource', 'GET', url, decision)
        // An event stream from the preview server is never useful: passthrough counts as blocked.
        return new ScriptedSocket(url.href, 'eventsource', decision.type === 'passthrough' ? { type: 'blocked' } : decision) as unknown as EventSource
      },
    })
  }

  // sendBeacon -------------------------------------------------------------
  if (typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon = function sendBeacon(raw: string | URL): boolean {
      const url = resolve(raw)
      if (!url) return false
      const decision = gate.decide('POST', url)
      log('beacon', 'POST', url, decision)
      return decision.type === 'mock'
    }
  }

  return { gate, inFlight: () => inFlight, held: () => held }
}

/**
 * Stand-in for a WebSocket or EventSource: opens and delivers the mock's
 * `events`, fails like a refused connection when blocked, and stays
 * connecting forever when the storm guard stopped it.
 */
class ScriptedSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED: number
  readyState = 0
  protocol = ''
  extensions = ''
  binaryType: BinaryType = 'blob'
  bufferedAmount = 0
  withCredentials = false
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null

  constructor(readonly url: string, private readonly kind: 'websocket' | 'eventsource', decision: Decision) {
    super()
    this.CLOSED = kind === 'websocket' ? 3 : 2
    if (decision.type === 'storm' || decision.type === 'cap') return
    const mock = decision.type === 'mock' ? decision.mock : null
    setTimeout(() => {
      if (!mock || mock.error) {
        this.readyState = this.CLOSED
        this.emit(new Event('error'))
        if (kind === 'websocket') this.emit(new CloseEvent('close', { code: 1006, wasClean: false }))
        return
      }
      if (mock.pending) return
      this.readyState = 1
      this.emit(new Event('open'))
      for (const event of mock.events ?? []) {
        setTimeout(() => {
          if (this.readyState !== 1) return
          const data = typeof event.data === 'string' ? event.data : JSON.stringify(event.data)
          this.emit(new MessageEvent('message', { data }))
        }, event.afterMs ?? 0)
      }
    }, mock?.delayMs ?? 0)
  }

  private emit(event: Event) {
    const handler = (this as unknown as Record<string, unknown>)['on' + event.type]
    if (typeof handler === 'function') handler.call(this, event)
    this.dispatchEvent(event)
  }

  send() {}

  close(code = 1000) {
    if (this.readyState === this.CLOSED) return
    this.readyState = this.CLOSED
    if (this.kind === 'websocket') this.emit(new CloseEvent('close', { code, wasClean: true }))
  }
}
