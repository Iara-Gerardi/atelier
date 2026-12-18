import { describe, expect, it } from 'vitest'
import { buildManifest } from './manifest'
import type { FrameModule } from '../runtime/modules'

const render = () => null
const module = (name: string, extra: Partial<FrameModule['meta']> = {}, states: FrameModule['default'] = { default: { render, description: 'd' } }): FrameModule => ({
  meta: { name, category: 'C', ...extra }, default: states,
})

describe('buildManifest', () => {
  it('lists serializable metadata with provider axes first', () => {
    const manifest = buildManifest([
      { file: 'b.frame.tsx', module: module('B', { variants: ['auth'], viewport: 'mobile', route: { pattern: '/[locale]/b' } }) },
    ], { variants: ['locale'] })
    expect(manifest.providerAxes).toEqual(['locale'])
    expect(manifest.frames[0]).toEqual({
      name: 'B', category: 'C', tags: [], variants: ['auth'], axes: ['locale', 'auth'], file: 'b.frame.tsx',
      states: { default: { description: 'd' } }, viewport: 'mobile', route: { pattern: '/[locale]/b' },
    })
    expect(() => structuredClone(manifest)).not.toThrow()
  })

  it('reports load failures, invalid modules and duplicate names instead of throwing', () => {
    const manifest = buildManifest([
      { file: 'a.frame.tsx', error: { name: 'Error', message: 'Failed to resolve import' } },
      { file: 'b.frame.tsx', module: module('Same') },
      { file: 'c.frame.tsx', module: module('Same') },
      { file: 'd.frame.tsx', module: { default: {} } as unknown as FrameModule },
      { file: 'e.frame.tsx', module: module('E', {}, { x: {} as never }) },
    ], {})
    expect(manifest.frames.map((f) => f.name)).toEqual(['Same'])
    expect(manifest.failures.map((f) => f.file)).toEqual(['a.frame.tsx', 'd.frame.tsx', 'e.frame.tsx'])
    expect(manifest.warnings[0]).toMatch(/declared by b.frame.tsx and c.frame.tsx/)
  })
})
