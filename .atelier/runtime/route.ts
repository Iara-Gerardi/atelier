/**
 * App route of a frame document (A9). The frame document's URL is replaced
 * with the route the frame declares, so `window.location`, `usePathname()`,
 * `useSearchParams()` and relative URLs behave like the app. This module has
 * no top-level browser access: shims import it and are also evaluated by the
 * dev server's SSR registry endpoint.
 */
import type { FrameRoute } from '../registry/types'

export interface ResolvedRoute {
  pathname: string
  search: string
  params: Record<string, string | string[]>
}

/** Merge a state's partial route over the frame's. */
export function mergeRoute(frame: FrameRoute | undefined, state: Partial<FrameRoute> | undefined): FrameRoute | undefined {
  if (!frame && !state?.pattern) return state?.search || state?.params ? { pattern: '/', ...state } : undefined
  return {
    pattern: state?.pattern ?? frame!.pattern,
    params: { ...frame?.params, ...state?.params },
    search: state?.search ?? frame?.search,
  }
}

function toSearch(search: FrameRoute['search']): string {
  if (!search) return ''
  if (typeof search === 'string') return !search || search.startsWith('?') ? search : '?' + search
  const query = new URLSearchParams(search).toString()
  return query ? '?' + query : ''
}

/**
 * Turn a Next.js route pattern into a concrete path. Route groups `(x)` and
 * parallel slots `@x` are dropped; `[x]`, `[...x]` and `[[...x]]` take their
 * values from `params`. A missing `[locale]` takes `variants.locale`; other
 * missing params fall back to their own name so the path stays well-formed.
 */
export function resolveRoute(route: FrameRoute | undefined, variants: Record<string, string> = {}): ResolvedRoute {
  if (!route) return { pathname: '/', search: '', params: {} }
  const params: Record<string, string | string[]> = {}
  const segments: string[] = []
  for (const segment of route.pattern.split('/').filter(Boolean)) {
    if (/^\(.*\)$/.test(segment) || segment.startsWith('@')) continue
    const dynamic = /^\[(\[)?(\.\.\.)?([^\]]+)\]?\]$/.exec(segment)
    if (!dynamic) { segments.push(segment); continue }
    const [, optional, catchAll, name] = dynamic
    let value: string | readonly string[] | undefined = route.params?.[name]
    if (value === undefined && name === 'locale' && variants.locale) value = variants.locale
    if (catchAll) {
      const list = value === undefined ? (optional ? [] : [name]) : typeof value === 'string' ? value.split('/') : [...value]
      if (list.length) params[name] = list
      segments.push(...list.map(encodeURIComponent))
    } else {
      const single = value === undefined ? name : typeof value === 'string' ? value : value.join('/')
      params[name] = single
      segments.push(encodeURIComponent(single))
    }
  }
  return { pathname: '/' + segments.join('/'), search: toSearch(route.search), params }
}

// ---------------------------------------------------------------------------
// Store read by the next/navigation shim
// ---------------------------------------------------------------------------

const listeners = new Set<() => void>()
let params: Record<string, string | string[]> = {}
let patched = false

function notify() {
  for (const listener of listeners) listener()
}

/** Patch `history` so in-frame URL changes re-render route consumers. Idempotent. */
export function installRouteStore(initial: Record<string, string | string[]>): void {
  params = initial
  if (patched || typeof window === 'undefined') return
  patched = true
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history)
    history[method] = (...args: Parameters<History['pushState']>) => {
      original(...args)
      notify()
    }
  }
  window.addEventListener('popstate', notify)
}

export function subscribeRoute(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function routeParams(): Record<string, string | string[]> {
  return params
}
