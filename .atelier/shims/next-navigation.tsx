/**
 * Atelier shim for `next/navigation`.
 *
 * Route hooks report the frame's app route (`meta.route`, see the README),
 * never the workbench URL, and re-render when the frame changes its own
 * query (`router.push('?tab=2')`). Navigation to another path is handed to
 * the workbench: in a scene the outcome whose `href` matches is dispatched,
 * otherwise it is logged as blocked. `redirect()` and `notFound()` throw typed
 * errors that the frame runtime classifies (and, for redirects, dispatches).
 */
import { useMemo, useSyncExternalStore } from 'react'
import { AtelierNotFound, AtelierRedirect } from '../runtime/errors'
import { frameNavigate } from '../runtime/navigation'
import { routeParams, subscribeRoute } from '../runtime/route'

export interface AtelierRouter {
  push: (href: string, options?: { scroll?: boolean }) => void
  replace: (href: string, options?: { scroll?: boolean }) => void
  prefetch: (href?: string) => void
  back: () => void
  forward: () => void
  refresh: () => void
}

const router: AtelierRouter = {
  push: (href) => { frameNavigate(href, 'router') },
  replace: (href) => { frameNavigate(href, 'router', { replace: true }) },
  prefetch: () => {},
  back: () => history.back(),
  forward: () => history.forward(),
  refresh: () => {},
}

export function useRouter(): AtelierRouter {
  return router
}

const serverPath = () => '/'
const serverSearch = () => ''

export function usePathname(): string {
  return useSyncExternalStore(subscribeRoute, () => location.pathname, serverPath)
}

/** Read-only view of the frame's query string. */
export class ReadonlyURLSearchParams extends URLSearchParams {
  append(): void { throw new Error('ReadonlyURLSearchParams cannot be modified.') }
  delete(): void { throw new Error('ReadonlyURLSearchParams cannot be modified.') }
  set(): void { throw new Error('ReadonlyURLSearchParams cannot be modified.') }
  sort(): void { throw new Error('ReadonlyURLSearchParams cannot be modified.') }
}

export function useSearchParams(): ReadonlyURLSearchParams {
  const search = useSyncExternalStore(subscribeRoute, () => location.search, serverSearch)
  return useMemo(() => new ReadonlyURLSearchParams(search), [search])
}

export function useParams<T extends Record<string, string | string[]> = Record<string, string | string[]>>(): T {
  return useSyncExternalStore(subscribeRoute, routeParams, routeParams) as T
}

export function useSelectedLayoutSegment(): string | null {
  return useSelectedLayoutSegments()[0] ?? null
}

export function useSelectedLayoutSegments(): string[] {
  const pathname = usePathname()
  return pathname.split('/').filter(Boolean)
}

export function redirect(href: string): never {
  throw new AtelierRedirect(href)
}

export const permanentRedirect = redirect

export function notFound(): never {
  throw new AtelierNotFound()
}

export function forbidden(): never {
  throw new AtelierNotFound()
}

export function unauthorized(): never {
  throw new AtelierNotFound()
}

export enum RedirectType {
  push = 'push',
  replace = 'replace',
}
