import { describe, expect, it } from 'vitest'
import { mergeRoute, resolveRoute } from './route'

describe('resolveRoute', () => {
  it('defaults to / without a route', () => {
    expect(resolveRoute(undefined)).toEqual({ pathname: '/', search: '', params: {} })
  })

  it('fills params, binds [locale] to the locale variant and drops groups', () => {
    expect(resolveRoute({ pattern: '/(marketing)/[locale]/view/[token]', params: { token: 'abc' } }, { locale: 'es' }))
      .toEqual({ pathname: '/es/view/abc', search: '', params: { locale: 'es', token: 'abc' } })
  })

  it('handles catch-all, optional catch-all and search', () => {
    expect(resolveRoute({ pattern: '/docs/[...slug]', params: { slug: ['a', 'b'] }, search: { tab: 'x' } }))
      .toEqual({ pathname: '/docs/a/b', search: '?tab=x', params: { slug: ['a', 'b'] } })
    expect(resolveRoute({ pattern: '/shop/[[...slug]]', search: 'q=1' })).toEqual({ pathname: '/shop', search: '?q=1', params: {} })
  })

  it('keeps missing params well-formed', () => {
    expect(resolveRoute({ pattern: '/u/[id]' }).pathname).toBe('/u/id')
  })
})

describe('mergeRoute', () => {
  it('merges a state route over the frame route', () => {
    expect(mergeRoute({ pattern: '/[locale]/x', params: { a: '1' } }, { search: '?tab=2', params: { b: '2' } }))
      .toEqual({ pattern: '/[locale]/x', params: { a: '1', b: '2' }, search: '?tab=2' })
    expect(mergeRoute(undefined, { search: '?q' })).toEqual({ pattern: '/', search: '?q' })
    expect(mergeRoute(undefined, undefined)).toBeUndefined()
  })
})
