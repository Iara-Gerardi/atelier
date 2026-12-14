import { describe, expect, it } from 'vitest'
import { parseAtelierConfig, resolveConfig } from './index'

describe('atelier config', () => {
  it('accepts an empty or partial config', () => {
    expect(parseAtelierConfig(undefined)).toEqual({})
    expect(parseAtelierConfig({ port: 6006, globalCss: false })).toEqual({ port: 6006, globalCss: false })
  })

  it('rejects unknown keys and wrong types with the offending path', () => {
    expect(() => parseAtelierConfig({ frameDir: 'x' })).toThrow(/frameDir|Unrecognized/)
    expect(() => parseAtelierConfig({ port: '5173' })).toThrow(/port/)
  })

  it('resolves defaults relative to the root', () => {
    const resolved = resolveConfig({}, '/repo')
    expect(resolved.framesDir).toBe('/repo/.atelier/frames')
    expect(resolved.mocksDir).toBe('/repo/.atelier/mocks')
    expect(resolved.port).toBe(5173)
  })
})
