import { describe, expect, it } from 'vitest'
import { isIgnoredPath, isScanInput } from './source'

describe('scan path filters', () => {
  it('ignores build output only at the root and Atelier output anywhere it lives', () => {
    expect(isIgnoredPath('build/index.js')).toBe(true)
    expect(isIgnoredPath('app/reports/page.tsx')).toBe(false)
    expect(isIgnoredPath('components/build/Step.tsx')).toBe(false)
    expect(isIgnoredPath('.atelier/generated/graph.json')).toBe(true)
    expect(isIgnoredPath('packages/ui/node_modules/x.ts')).toBe(true)
  })

  it('treats code, configs and feature contracts as scan inputs', () => {
    expect(isScanInput('app/reports/page.tsx')).toBe(true)
    expect(isScanInput('features/home/index.md')).toBe(true)
    expect(isScanInput('.atelier/generated/report.json')).toBe(false)
    expect(isScanInput('docs/vision.md')).toBe(false)
    expect(isScanInput('components/Card.test.tsx')).toBe(false)
  })
})
