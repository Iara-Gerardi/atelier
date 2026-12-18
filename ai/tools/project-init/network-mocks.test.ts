import { describe, expect, test } from 'vitest'
import { mockUrl, printNetworkMocks } from './network-mocks'

describe('scenario network → frame runtime mocks (I1)', () => {
  test('maps every response kind onto NetworkMock fields', () => {
    const text = printNetworkMocks([
      { match: { method: 'GET', url: '/api/channels' }, respond: 'pending', evidence: 'a.tsx:1' },
      { match: { method: 'GET', url: '/api/channels' }, respond: 'network-error', evidence: 'a.tsx:1' },
      { match: { method: 'POST', url: '/api/items/*' }, respond: { status: 200, json: [{ id: 1 }], delayMs: 50 }, evidence: 'b.tsx:2' },
    ])!
    const mocks = new Function(`return ${text}`)()
    expect(mocks).toEqual([
      { method: 'GET', url: '/api/channels', pending: true, label: 'scenario · a.tsx:1' },
      { method: 'GET', url: '/api/channels', error: 'network', label: 'scenario · a.tsx:1' },
      { method: 'POST', url: '/api/items/*', status: 200, json: [{ id: 1 }], delayMs: 50, label: 'scenario · b.tsx:2' },
    ])
    expect(printNetworkMocks([])).toBeNull()
  })
  test('unknown prefixes and URLs become RegExps', () => {
    const suffix = new Function(`return ${mockUrl('*/channels')}`)() as RegExp
    expect(suffix.test('https://api.example.com/v1/channels?x=1')).toBe(true)
    expect(suffix.test('https://api.example.com/v1/channels/2')).toBe(false)
    const any = new Function(`return ${mockUrl(null)}`)() as RegExp
    expect(any.test('http://localhost:5173/x')).toBe(true)
  })
})
