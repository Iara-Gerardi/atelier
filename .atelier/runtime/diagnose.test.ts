import { describe, expect, it } from 'vitest'
import { classifyOutcome, type OutcomeSignals } from './diagnose'

function signals(overrides: Partial<OutcomeSignals> = {}): OutcomeSignals {
  return {
    errors: [],
    asyncComponents: [],
    network: { blocked: [], storms: [], inFlight: 0 },
    navigations: [],
    dom: { visible: true, alerts: [], brokenMedia: [], suspended: false },
    quiet: true,
    ...overrides,
  }
}
const dom = (overrides: Partial<NonNullable<OutcomeSignals['dom']>>) => ({ visible: true, alerts: [], brokenMedia: [], suspended: false, ...overrides })

describe('classifyOutcome', () => {
  it('reports ready and empty from the DOM', () => {
    expect(classifyOutcome(signals()).kind).toBe('ready')
    expect(classifyOutcome(signals({ dom: dom({ visible: false }) })).kind).toBe('empty')
    expect(classifyOutcome(signals({ dom: null })).kind).toBe('booting')
  })

  it('recognizes typed control errors by digest', () => {
    const redirect = classifyOutcome(signals({ errors: [{ source: 'render', error: { name: 'AtelierRedirect', message: 'x', digest: 'ATELIER_REDIRECT;/login' } }] }))
    expect(redirect).toMatchObject({ kind: 'redirect', detail: 'redirect("/login")' })
    expect(classifyOutcome(signals({ errors: [{ source: 'render', error: { name: 'E', message: 'x', digest: 'ATELIER_NOT_FOUND' } }] })).kind).toBe('not-found')
    expect(classifyOutcome(signals({ errors: [{ source: 'render', error: { name: 'E', message: 'x', digest: 'ATELIER_SERVER_ONLY;cookies()' } }] })).kind).toBe('server-only')
  })

  it('names async components, from the console hook or from the thrown error', () => {
    expect(classifyOutcome(signals({ asyncComponents: ['PublicCanvas'], network: { blocked: [], storms: ['GET /x'], inFlight: 0 } })))
      .toMatchObject({ kind: 'async-component', detail: 'PublicCanvas is an async component' })
    const thrown = classifyOutcome(signals({ errors: [{ source: 'uncaught', error: { name: 'Error', message: 'An unknown Component is an async Client Component. Only…' } }] }))
    expect(thrown.kind).toBe('async-component')
  })

  it('orders causes before symptoms', () => {
    const blockedWithAlert = signals({ network: { blocked: ['GET /api/x'], storms: [], inFlight: 0 }, dom: dom({ alerts: ['Failed to load'] }) })
    expect(classifyOutcome(blockedWithAlert).kind).toBe('network-blocked')
    expect(classifyOutcome(signals({ network: { blocked: ['GET /a'], storms: ['GET /b'], inFlight: 0 } })).kind).toBe('request-storm')
    expect(classifyOutcome(signals({ errors: [{ source: 'render', error: { name: 'Error', message: 'boom' } }], network: { blocked: [], storms: ['GET /b'], inFlight: 0 } })).kind).toBe('render-error')
    expect(classifyOutcome(signals({ dom: dom({ alerts: ['Nope'] }) })).kind).toBe('app-error')
    expect(classifyOutcome(signals({ dom: dom({ brokenMedia: ['/a.png'] }) })).kind).toBe('broken-media')
    expect(classifyOutcome(signals({ navigations: ['/en/login'] })).kind).toBe('navigation-blocked')
  })

  it('treats server-only messages as server-only, and late errors as render errors', () => {
    expect(classifyOutcome(signals({ errors: [{ source: 'render', error: { name: 'Error', message: 'This module cannot be imported from a Client Component module' } }] })).kind).toBe('server-only')
    expect(classifyOutcome(signals({ errors: [{ source: 'rejection', error: { name: 'Error', message: 'late' } }] }))).toMatchObject({ kind: 'render-error', detail: 'Uncaught: late' })
  })

  it('is waiting while suspended or while mocked requests are in flight, never settled', () => {
    expect(classifyOutcome(signals({ dom: dom({ suspended: true }) }))).toMatchObject({ kind: 'waiting', settled: false })
    expect(classifyOutcome(signals({ network: { blocked: [], storms: [], inFlight: 2 } }))).toMatchObject({ kind: 'waiting', settled: false })
  })
})
