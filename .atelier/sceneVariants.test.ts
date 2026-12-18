import { describe, expect, it, vi } from 'vitest'
import type { SceneDef } from './registry/types'
vi.mock('./variants', () => import('../test/helpers/variantsMock'))

import { gateVariantKeys, sceneVariantKeys } from './sceneVariants'

const noFrameVariants = () => undefined

describe('scene variant keys', () => {
  it('includes axes read only by a gate', () => {
    const scene: SceneDef = {
      initial: 'a',
      nodes: {
        a: { frame: 'Plain', state: 'idle', gate: ({ variants }) => variants.auth === 'admin', fallback: 'b' },
        b: { frame: 'Plain', state: 'idle' },
      },
    }
    expect(sceneVariantKeys(scene, noFrameVariants)).toEqual(['auth'])
  })

  it('includes axes flipped by an outcome set', () => {
    const scene: SceneDef = {
      initial: 'a',
      nodes: {
        a: {
          frame: 'Login',
          state: 'idle',
          outcomes: [{ id: 'in', frame: 'Home', state: 'idle', trigger: 'Submit', description: 'Signed in', set: { auth: 'student' } }],
        },
      },
    }
    expect(sceneVariantKeys(scene, noFrameVariants)).toEqual(['auth'])
  })

  it('keeps frame-declared axes and ignores unrelated scenes', () => {
    const scene: SceneDef = { initial: 'a', nodes: { a: { frame: 'Form', state: 'idle' } } }
    expect(sceneVariantKeys(scene, (name) => (name === 'Form' ? ['auth'] : undefined))).toEqual(['auth'])
    expect(sceneVariantKeys(scene, noFrameVariants)).toEqual([])
  })

  it('records reads from gates that throw', () => {
    expect(gateVariantKeys(({ variants }) => { if (variants.auth) throw new Error('boom'); return true })).toEqual(['auth'])
  })
})
