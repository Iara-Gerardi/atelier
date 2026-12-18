import { describe, expect, it } from 'vitest'
import { findMock, matchUrl, NetworkGate } from './network'
import type { NetworkMock } from '../registry/types'

const ORIGIN = 'http://localhost:5173'
const url = (href: string) => new URL(href, ORIGIN + '/es/view/abc')

describe('matchUrl', () => {
  it.each([
    ['/api/items', '/api/items', true],
    ['/api/items', '/api/items?page=2', true],
    ['/api/items', '/api/items/1', false],
    ['/api/items/*', '/api/items/1', true],
    ['/api/items/*', '/api/items/1/x', false],
    ['/api/**', '/api/items/1/x', true],
    ['/api/items?page=2', '/api/items?page=2&q=1', true],
    ['/api/items?page=2', '/api/items?page=3', false],
    ['/api/items?page=*', '/api/items', false],
    ['api/items', '/api/items', true],
    ['/api/items', 'https://other.dev/api/items', false],
    ['https://api.example.com/v1/**', 'https://api.example.com/v1/users/1', true],
    ['https://api.example.com', 'https://api.example.com/', true],
    ['https://api.example.com/v1/*', 'https://evil.example.com/v1/x', false],
  ])('%s vs %s → %s', (pattern, target, expected) => {
    expect(matchUrl(pattern, url(target), ORIGIN)).toBe(expected)
  })

  it('tests a RegExp against the absolute URL', () => {
    expect(matchUrl(/\/users\/\d+$/, url('/api/users/12'), ORIGIN)).toBe(true)
  })
})

describe('findMock precedence', () => {
  const state: NetworkMock = { url: '/api/x', json: 'state' }
  const frame: NetworkMock = { url: '/api/x', json: 'frame' }
  const project: NetworkMock = { url: '/api/**', json: 'project' }
  const post: NetworkMock = { url: '/api/x', method: 'post', json: 'post' }
  const request = (method: string, href: string) => ({ method, url: url(href) })

  it('prefers state, then frame, then project mocks', () => {
    expect(findMock({ state: [state], frame: [frame], project: [project] }, request('GET', '/api/x'), ORIGIN)).toBe(state)
    expect(findMock({ frame: [frame], project: [project] }, request('GET', '/api/x'), ORIGIN)).toBe(frame)
    expect(findMock({ frame: [frame], project: [project] }, request('GET', '/api/y'), ORIGIN)).toBe(project)
  })

  it('matches methods case-insensitively and skips used once-mocks', () => {
    expect(findMock({ state: [post, state] }, request('POST', '/api/x'), ORIGIN)).toBe(post)
    expect(findMock({ state: [post] }, request('GET', '/api/x'), ORIGIN)).toBeUndefined()
    const once: NetworkMock = { url: '/api/x', once: true }
    expect(findMock({ state: [once, frame] }, request('GET', '/api/x'), ORIGIN, new Set([once]))).toBe(frame)
  })
})

describe('NetworkGate', () => {
  it('blocks unmatched requests by default and passes same-origin GETs only when allowed', () => {
    const gate = new NetworkGate(ORIGIN)
    expect(gate.decide('GET', url('/api/x')).type).toBe('blocked')
    expect(gate.decide('POST', url('https://api.dev/x')).type).toBe('blocked')
    gate.policy.unmatched = 'passthrough-get'
    expect(gate.decide('GET', url('/data.json')).type).toBe('passthrough')
    expect(gate.decide('POST', url('/api/write')).type).toBe('blocked')
    expect(gate.decide('GET', url('https://api.dev/x')).type).toBe('blocked')
    expect([...gate.blocked]).toContain('POST /api/write')
  })

  it('stops a storm after stormLimit requests per window, ignoring the query', () => {
    let now = 0
    const gate = new NetworkGate(ORIGIN, () => now)
    gate.levels = { state: [{ url: '/api/x', json: 1 }] }
    const results = Array.from({ length: 25 }, (_, i) => gate.decide('GET', url(`/api/x?i=${i}`)).type)
    expect(results.filter((type) => type === 'mock')).toHaveLength(20)
    expect(results.at(-1)).toBe('storm')
    expect([...gate.storms]).toEqual(['GET /api/x'])
    now = 10_000
    expect(gate.decide('GET', url('/api/x')).type).toBe('storm')
  })

  it('caps the total number of requests per document', () => {
    const gate = new NetworkGate(ORIGIN)
    gate.policy.maxRequests = 3
    gate.policy.stormLimit = 100
    const types = ['/a', '/b', '/c', '/d'].map((path) => gate.decide('GET', url(path)).type)
    expect(types).toEqual(['blocked', 'blocked', 'blocked', 'cap'])
  })
})
