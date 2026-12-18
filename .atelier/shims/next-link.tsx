/**
 * Atelier shim for `next/link`.
 *
 * Renders a plain anchor. A click never navigates the frame document: a
 * query- or hash-only change updates the frame's own URL (tabs keep working),
 * anything else is handed to the workbench, which dispatches a matching scene
 * outcome or logs the navigation as blocked.
 */
import { forwardRef, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { frameNavigate } from '../runtime/navigation'

type Href = string | { pathname?: string; query?: Record<string, string | number | readonly string[] | undefined>; hash?: string }

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: Href
  children?: ReactNode
  // Next-specific props accepted and ignored by the preview.
  prefetch?: boolean | null
  replace?: boolean
  scroll?: boolean
  shallow?: boolean
  passHref?: boolean
  legacyBehavior?: boolean
  locale?: string | false
}

export function hrefToString(href: Href): string {
  if (typeof href === 'string') return href
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(href.query ?? {})) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item))
  }
  const search = query.toString()
  const hash = href.hash ? (href.hash.startsWith('#') ? href.hash : '#' + href.hash) : ''
  return (href.pathname ?? '') + (search ? '?' + search : '') + hash || '#'
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, children, onClick, prefetch, replace, scroll, shallow, passHref, legacyBehavior, locale, ...rest },
  ref,
) {
  const target = hrefToString(href)

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (event.defaultPrevented || target.startsWith('#')) return
    event.preventDefault()
    frameNavigate(target, 'link', { replace })
  }

  return (
    <a ref={ref} href={target} onClick={handleClick} {...rest}>
      {children}
    </a>
  )
})

export default Link
