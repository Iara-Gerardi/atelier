import { describe, expect, it } from 'vitest'
import type { Outcome, SceneDef } from './registry/types'
import { applyOutcome, matchHref, matchOutcomeByHref, outcomeTarget } from './sceneRouting'

const locales = ['en', 'es']

describe('matchHref (A10)', () => {
  it.each([
    // target, pattern, options, matches
    ['/en/login', '/login', { locales }, true],
    ['/login', '/en/login', { locales }, true],
    ['/es/login', '/[locale]/login', {}, true],
    ['/en/login', '/login', {}, false],
    ['/canvas/1', '/canvas/[id]', {}, true],
    ['/canvas/1/edit', '/canvas/[id]', {}, false],
    ['/docs/a/b/c', '/docs/[...slug]', {}, true],
    ['/docs', '/docs/[...slug]', {}, false],
    ['/docs', '/docs/[[...slug]]', {}, true],
    ['/login?next=%2Fcanvas', '/login', {}, true],
    ['/login', '/login?next=/canvas', {}, false],
    ['/login?next=/canvas&x=1', '/login?next=/canvas', {}, true],
    ['/login/', '/login', {}, true],
    ['/login#form', '/login', {}, true],
    ['/login-help', '/log', {}, false],
    ['/login', '/', {}, false],
    ['/', '/', {}, true],
    ['/en', '/', { locales }, true],
    ['/app/login', '/login', { basePath: '/app' }, true],
    ['/app/en/login', '/login', { basePath: '/app/', locales }, true],
    ['/(marketing)/pricing', '/pricing', {}, true],
    ['/pricing', '/(marketing)/pricing', {}, true],
    ['https://api.example.com/login', '/login', {}, false],
    ['https://example.com/a', 'https://example.com/a', {}, true],
  ] as const)('%s vs %s', (target, pattern, options, matches) => {
    expect(matchHref(target, pattern, options) !== null).toBe(matches)
  })

  it('prefers the most specific outcome, then declaration order', () => {
    const outcomes = [
      { id: 'any', href: '/canvas/[id]' },
      { id: 'one', href: '/canvas/1' },
      { id: 'catch', href: '/canvas/[...rest]' },
    ] as Outcome[]
    expect(matchOutcomeByHref(outcomes, '/canvas/1')?.outcome.id).toBe('one')
    expect(matchOutcomeByHref(outcomes, '/canvas/2')?.outcome.id).toBe('any')
    expect(matchOutcomeByHref(outcomes, '/canvas/2/x')?.outcome.id).toBe('catch')
    expect(matchOutcomeByHref(outcomes, '/other')).toBeUndefined()
  })
})

const outcome = (id: string, frame: string, state: string, extra: Partial<Outcome> = {}): Outcome =>
  ({ id, frame, state, description: '', trigger: 'click', ...extra })

describe('scene node transitions (A10)', () => {
  const scene: SceneDef = {
    initial: 'a',
    nodes: {
      a: { frame: 'A', state: 'default', outcomes: [outcome('next', 'B', 'default', { to: 'b' })] },
      b: { frame: 'B', state: 'default', outcomes: [outcome('next', 'C', 'done', { to: 'c' })] },
      c: { frame: 'C', state: 'done' },
    },
  }

  it('a hand-written A → B → C scene reaches node C through `to`', () => {
    const first = applyOutcome(scene, { nodeId: 'a' }, scene.nodes.a.outcomes![0])
    expect(first).toMatchObject({ node: 'b', position: { nodeId: 'b' }, noop: false })
    const second = applyOutcome(scene, first.position, scene.nodes.b.outcomes![0])
    expect(second).toMatchObject({ node: 'c', position: { nodeId: 'c' }, noop: false })
    expect(second.result).toMatch(/dispatched next → node c/)
  })

  it('infers the node without `to`, whatever the scene category', () => {
    const inferred: SceneDef = {
      initial: 'a',
      nodes: {
        a: { frame: 'A', state: 'default' },
        b: { frame: 'B', state: 'one' },
        c: { frame: 'B', state: 'two' },
        d: { frame: 'D', state: 'default' },
      },
    }
    expect(outcomeTarget(inferred, outcome('x', 'B', 'two'))).toBe('c')
    expect(outcomeTarget(inferred, outcome('x', 'D', 'other'))).toBe('d')
    expect(outcomeTarget(inferred, outcome('d', 'D', 'other'))).toBe('d')
    expect(outcomeTarget(inferred, outcome('x', 'B', 'three'))).toBeUndefined()
    expect(outcomeTarget(inferred, outcome('x', 'Z', 'default'))).toBeUndefined()
    expect(outcomeTarget(inferred, outcome('x', 'B', 'one', { to: 'missing' }))).toBeUndefined()
  })

  it('without a target node, shows the outcome frame on the same node; a repeat is a no-op', () => {
    const lone: SceneDef = { initial: 'a', nodes: { a: { frame: 'A', state: 'default' } } }
    const first = applyOutcome(lone, { nodeId: 'a' }, outcome('err', 'Err', 'error'))
    expect(first).toMatchObject({ node: undefined, position: { nodeId: 'a', frame: 'Err', state: 'error' }, noop: false })
    const again = applyOutcome(lone, first.position, outcome('err', 'Err', 'error'))
    expect(again.noop).toBe(true)
    expect(again.result).toMatch(/^no-op: outcome err kept Err · error on node a/)
  })
})
