import { describe, expect, it } from 'vitest'
import { affectedFrames, frameModuleKey, type GraphNode } from './frame-versions'

function graph() {
  const node = (file: string | null): GraphNode & { importers: Set<GraphNode> } => ({ file, importers: new Set() })
  const loaders = node('/pkg/.atelier/runtime/modules.ts')
  const frameA = node('/app/atelier/frames/A.frame.tsx')
  const frameB = node('/app/atelier/frames/B.frame.tsx')
  const card = node('/app/components/Card.tsx')
  const button = node('/app/components/Button.tsx')
  const providers = node('/app/atelier/providers.tsx')
  frameA.importers.add(loaders)
  frameB.importers.add(loaders)
  card.importers.add(frameA)
  button.importers.add(card)
  button.importers.add(frameB)
  providers.importers.add(loaders)
  return { frameA, frameB, card, button, providers }
}

const options = {
  isFrame: (file: string) => file.endsWith('.frame.tsx'),
  isWorkbench: (file: string) => file.startsWith('/pkg/.atelier/'),
  key: (file: string) => frameModuleKey('/app', file),
}

describe('per-frame versions (A12)', () => {
  it('a frame edit only affects that frame', () => {
    expect(affectedFrames([graph().frameA], options)).toEqual({ frames: ['/atelier/frames/A.frame.tsx'], all: false })
  })
  it('a component edit affects the frames that import it, transitively', () => {
    const g = graph()
    expect(affectedFrames([g.card], options)).toEqual({ frames: ['/atelier/frames/A.frame.tsx'], all: false })
    expect(affectedFrames([g.button], options).frames).toEqual(['/atelier/frames/A.frame.tsx', '/atelier/frames/B.frame.tsx'])
  })
  it('a change that reaches the workbench runtime (providers, network, global CSS) affects every frame', () => {
    expect(affectedFrames([graph().providers], options)).toEqual({ frames: [], all: true })
  })
  it('names frames like Vite names aliased glob keys', () => {
    expect(frameModuleKey('/repo', '/repo/.atelier/frames/Badge.frame.tsx')).toBe('/.atelier/frames/Badge.frame.tsx')
    expect(frameModuleKey('/repo/test/fixtures/e2e-app', '/repo/test/fixtures/frames/A.frame.tsx')).toBe('../frames/A.frame.tsx')
  })
})
