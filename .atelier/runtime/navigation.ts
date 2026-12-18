/**
 * Navigation guard (A3). Nothing a frame does can navigate its document away
 * or reach the shell: links, anchors, form submissions, `location.*`,
 * `window.open`, `router.*` and `redirect()` are intercepted and reported.
 * Same-path URL changes (query or hash only, e.g. tabs synced to `?tab=`) stay
 * inside the frame document. Modal dialogs (`alert`, `confirm`, `prompt`)
 * are reported instead of blocking the page.
 *
 * No top-level browser access: the Next shims import `frameNavigate`.
 */
import type { NavigationVia } from './protocol'

type Reporter = (href: string, via: NavigationVia) => void

let reporter: Reporter = (href, via) => {
  if (typeof console !== 'undefined') console.info(`[atelier] ${via} navigation to "${href}" kept in the preview.`)
}

/** Display form of a destination: path for same-origin URLs, absolute otherwise. */
export function displayHref(url: URL): string {
  return url.origin === location.origin ? url.pathname + url.search + url.hash : url.href
}

/**
 * Navigate from frame code (Link clicks, `router.push`). Returns `'in-frame'`
 * when only the query or hash changed (the frame's own URL is updated and
 * route consumers re-render) or `'reported'` when the navigation was handed
 * to the workbench (scene dispatch or a "navigation blocked" diagnostic).
 */
export function frameNavigate(href: string, via: NavigationVia, options: { replace?: boolean } = {}): 'in-frame' | 'reported' {
  let url: URL
  try { url = new URL(href, location.href) } catch { reporter(href, via); return 'reported' }
  if (url.origin === location.origin && url.pathname === location.pathname) {
    history[options.replace ? 'replaceState' : 'pushState'](history.state, '', url.pathname + url.search + url.hash)
    return 'in-frame'
  }
  reporter(displayHref(url), via)
  return 'reported'
}

function anchorOf(event: Event): HTMLAnchorElement | SVGAElement | HTMLAreaElement | null {
  for (const node of event.composedPath()) {
    if (node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement || node instanceof SVGAElement) return node
  }
  return null
}

function anchorHref(anchor: HTMLAnchorElement | SVGAElement | HTMLAreaElement): string | null {
  if (anchor instanceof SVGAElement) return anchor.href.baseVal || anchor.getAttribute('xlink:href')
  return anchor.getAttribute('href')
}

interface NavigateEventLike extends Event {
  navigationType: 'push' | 'replace' | 'reload' | 'traverse'
  destination: { url: string; sameDocument: boolean }
  hashChange: boolean
  formData: FormData | null
  sourceElement?: Element | null
  cancelable: boolean
}

export function installNavigation(options: {
  report: Reporter
  blocked: (api: string, detail?: string) => void
  /** The document tried to reload itself; the shell should remount it. */
  reload: () => void
}): void {
  reporter = options.report
  const navigation = (window as unknown as { navigation?: EventTarget }).navigation

  if (navigation) {
    navigation.addEventListener('navigate', (raw) => {
      const event = raw as NavigateEventLike
      if (event.destination.sameDocument || event.hashChange) return
      if (!event.cancelable) return
      event.preventDefault()
      if (event.navigationType === 'reload') return options.reload()
      if (event.navigationType === 'traverse') return
      const url = new URL(event.destination.url)
      const source = event.sourceElement
      const fromForm = Boolean(event.formData) || source instanceof HTMLFormElement
        || (source instanceof HTMLElement && !source.closest('a, area') && Boolean(source.closest('form')))
      const via: NavigationVia = fromForm ? 'form' : source ? 'anchor' : 'location'
      options.report(displayHref(url), via)
    })
  }

  // Anchors that target another browsing context, plus every anchor and form
  // when the Navigation API is unavailable. Bubble phase: app handlers
  // (including the Link shim) run first and may have handled the click.
  window.addEventListener('click', (event) => {
    if (event.defaultPrevented) return
    const anchor = anchorOf(event)
    if (!anchor) return
    const href = anchorHref(anchor)
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) return
    const target = anchor.getAttribute('target')
    const external = Boolean(target && target !== '_self') || anchor.hasAttribute('download')
    if (!external && navigation) return
    event.preventDefault()
    options.report(displayHref(new URL(href, location.href)), 'anchor')
  })
  window.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return
    const form = event.target as HTMLFormElement
    const target = form.getAttribute('target')
    if (navigation && !(target && target !== '_self')) return
    event.preventDefault()
    options.report(displayHref(new URL(form.getAttribute('action') || location.href, location.href)), 'form')
  })

  window.open = ((url?: string | URL) => {
    options.blocked('window.open', url === undefined ? undefined : String(url))
    return null
  }) as typeof window.open
  window.alert = (message?: unknown) => { options.blocked('alert', message === undefined ? undefined : String(message)) }
  window.confirm = (message?: string) => { options.blocked('confirm', message); return false }
  window.prompt = (message?: string) => { options.blocked('prompt', message); return null }
}
