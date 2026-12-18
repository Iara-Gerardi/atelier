import type { NetworkExpectation } from './scenarios'

/**
 * Turns a scenario's network expectations into the frame runtime's
 * `NetworkMock` declarations (`state.network`), printed as source. Generated
 * frames use the same mechanism as hand-written ones: the runtime never reads
 * `scenario.network`.
 *
 * URL patterns from the analysis (`/api/items/*`) are network globs already.
 * A pattern with an unknown prefix (`*` + `/channels`, from
 * `` `${API}/channels` ``) becomes a RegExp on the end of the URL; an unknown
 * URL matches any request of that method.
 */
export function mockUrl(pattern: string | null | undefined): string {
  if (!pattern || pattern === '*') return '/^[a-z]+:\\/\\//i'
  if (pattern.startsWith('/') || /^[a-z][a-z0-9+.-]*:\/\//i.test(pattern)) return JSON.stringify(pattern)
  const source = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[^?#]*')
  return `/${source}(?:[?#].*)?$/`
}

export function printNetworkMocks(expectations: readonly NetworkExpectation[]): string | null {
  if (!expectations.length) return null
  const items = expectations.map((expectation) => {
    const fields = [`method: ${JSON.stringify(expectation.match.method)}`, `url: ${mockUrl(expectation.match.url)}`]
    const respond = expectation.respond
    if (respond === 'pending') fields.push('pending: true')
    else if (respond === 'network-error') fields.push(`error: "network"`)
    else {
      fields.push(`status: ${respond.status}`)
      if (respond.json !== undefined) fields.push(`json: ${JSON.stringify(respond.json)}`)
      if (respond.delayMs) fields.push(`delayMs: ${respond.delayMs}`)
    }
    fields.push(`label: ${JSON.stringify(`scenario · ${expectation.evidence}`)}`)
    return `{ ${fields.join(', ')} }`
  })
  return `[${items.join(', ')}]`
}
