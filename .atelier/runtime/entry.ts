/**
 * Entry of every document that runs project code. The guards are installed
 * synchronously, before any project module (including the host stylesheet)
 * is evaluated:
 *   1. storage isolation   2. network guard   3. navigation guard
 *   4. error capture       5. route (frame documents)
 * Only then does the document module load project code dynamically.
 *
 * Modes (query parameter of `/.atelier/index.html`):
 *   - `atelier-frame=<RenderRequest JSON>`: one frame state, live or (with
 *     `capture`) as an overview thumbnail.
 *   - `atelier-manifest`: loads every frame module and reports metadata.
 */
import { connectBridge, onHostMessage, postToHost } from './bridge'
import { SignalCollector } from './collector'
import { installErrorCapture } from './errors'
import { installNavigation } from './navigation'
import { installNetwork, type NetworkRuntime } from './network'
import { installRouteStore, resolveRoute } from './route'
import { installStorage, type StorageRuntime } from './storage'
import { installTimers } from './timers'
import type { RenderRequest } from './protocol'

export type DocumentMode = 'frame' | 'manifest'

export interface BootedDocument {
  mode: DocumentMode
  request: RenderRequest | null
  collector: SignalCollector
  network: NetworkRuntime
  storage: StorageRuntime
}

export function documentMode(search: string): DocumentMode | null {
  const params = new URLSearchParams(search)
  if (params.has('atelier-frame')) return 'frame'
  if (params.has('atelier-manifest')) return 'manifest'
  return null
}

function parseRequest(raw: string | null): RenderRequest | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as RenderRequest
    return typeof value?.frame === 'string' && typeof value.file === 'string' ? value : null
  } catch {
    return null
  }
}

export function bootDocument(mode: DocumentMode): BootedDocument {
  const params = new URLSearchParams(location.search)
  const request = mode === 'frame' ? parseRequest(params.get('atelier-frame')) : null
  const session = request?.session ?? params.get('session') ?? `${mode}-${Math.random().toString(36).slice(2)}`
  const parentOrigin = request?.parentOrigin ?? params.get('parentOrigin') ?? location.origin
  connectBridge(session, parentOrigin)
  const collector = new SignalCollector()
  const blocked = (api: string, detail?: string) => postToHost({ type: 'blocked', api, detail })

  const storage = installStorage({ documentId: session, blocked })
  const network = installNetwork({
    report: (entry) => postToHost({ type: 'network', entry }),
    onChange: () => collector.schedule(),
  })
  collector.network = network
  installNavigation({
    report: (href, via) => {
      collector.navigation(href)
      postToHost({ type: 'navigate', href, via })
    },
    blocked,
    reload: () => postToHost({ type: 'reset-request', reason: 'The frame document tried to reload itself.' }),
  })
  installTimers({ onChange: () => collector.schedule() })
  installErrorCapture({
    record: (source, error) => collector.record(source, error),
    asyncComponent: (name) => collector.asyncComponent(name),
  })
  onHostMessage((message) => {
    if (message.type === 'ping') postToHost({ type: 'pong', seq: message.seq })
    if (message.type === 'close-overlays') closeOverlays()
  })
  ;(window as unknown as { __atelier?: unknown }).__atelier = {
    mode,
    request,
    diagnosis: () => collector.diagnosis(),
  }

  if (request) {
    storage.seed({ ...request.storage, cookies: request.cookies })
    const route = resolveRoute(request.route, request.variants)
    // From here on `location` is the app route; the request stays in `window.__atelier`.
    history.replaceState(null, '', route.pathname + route.search)
    installRouteStore(route.params)
  }
  postToHost({ type: 'boot' })
  return { mode, request, collector, network, storage }
}

/**
 * Hide what overlays the frame (portals, open dialogs, popovers, scroll and
 * pointer locks) without unmounting anything, so the underlying UI can be
 * inspected. Controlled modals cannot be closed from outside; this is the
 * escape hatch. "Reset" reloads the document instead.
 */
export function closeOverlays(): void {
  for (const dialog of document.querySelectorAll('dialog[open]')) (dialog as HTMLDialogElement).close()
  try {
    for (const popover of document.querySelectorAll(':popover-open')) (popover as HTMLElement).hidePopover()
  } catch {
    // :popover-open unsupported.
  }
  for (const child of [...document.body.children]) {
    if (child.id === 'root' || /^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(child.tagName)) continue
    ;(child as HTMLElement).style.setProperty('display', 'none', 'important')
    child.setAttribute('data-atelier-hidden-overlay', '')
  }
  for (const element of [document.body, document.documentElement]) {
    element.style.removeProperty('pointer-events')
    element.style.removeProperty('overflow')
    element.removeAttribute('inert')
  }
  document.querySelector('#root')?.removeAttribute('inert')
  document.querySelector('#root')?.removeAttribute('aria-hidden')
}
