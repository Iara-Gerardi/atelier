import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commitLabChanges, previewLabDiff, revertLabSnapshot } from './commit'
import { dismantleLabs } from './dismantle'
import { collectLabExtraction, inventoryLabForFrame } from './extract'
import { interpretLabSession } from './interpret'
import type { LabMeasure } from './schema'
import { stampLabSource } from './stamp'
import { listLabExperiments, loadLabExperiment, saveLabExperiment } from './store'

const repoRoot = path.resolve(import.meta.dirname, '../../..')
const tempDirs: string[] = []

function makeTempProject(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'atelier-lab-test-'))
  tempDirs.push(dir)
  mkdirSync(path.join(dir, '.atelier/mocks'), { recursive: true })
  mkdirSync(path.join(dir, 'components/ui'), { recursive: true })

  writeFileSync(
    path.join(dir, 'components/ui/Badge.tsx'),
    `import type { ReactNode } from 'react'

type Variant = 'default' | 'success'
const variantClasses: Record<Variant, string> = {
  default: 'bg-indigo-50 text-indigo-700',
  success: 'bg-green-50 text-green-700',
}

export function Badge({ variant = 'default', children }: { variant?: Variant; children: ReactNode }) {
  return <span className={\`rounded-full px-2 text-xs \${variantClasses[variant]}\`}>{children}</span>
}
`,
    'utf8',
  )

  writeFileSync(
    path.join(dir, 'components/ProductGrid.tsx'),
    `import { Badge } from '@/components/ui/Badge'

const PAGE_SIZE = 4

export function ProductGrid({ items }: { items: string[] }) {
  const visible = items.slice(0, PAGE_SIZE)
  return (
    <div className="max-w-lg rounded-xl border border-gray-200 bg-white p-6">
      <h1 className="text-xl font-semibold text-gray-900">Featured Gear</h1>
      <div className="grid grid-cols-2 gap-3">
        {visible.map((item) => (
          <div key={item} className="rounded-lg bg-slate-50 p-3">
            <span className="text-sm text-gray-800">{item}</span>
            <Badge>In stock</Badge>
          </div>
        ))}
      </div>
    </div>
  )
}
`,
    'utf8',
  )

  writeFileSync(
    path.join(dir, '.atelier/mocks/ProductGrid.frame.tsx'),
    `import { ProductGrid } from '@/components/ProductGrid'
export const meta = { name: 'ProductGrid', category: 'Test' }
export default {
  default: { render: () => <ProductGrid items={['Desk', 'Lamp']} /> },
}
`,
    'utf8',
  )

  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('collectLabExtraction and stampLabSource', () => {
  it('extracts style, prop, copy, layout, and constant knob candidates across closure', () => {
    const dir = makeTempProject()
    const inventory = inventoryLabForFrame(dir, 'ProductGrid')

    expect(inventory.nodes.some((node) => node.kind === 'knob' && node.knobName === 'PAGE_SIZE')).toBe(true)
    expect(inventory.nodes.some((node) => node.kind === 'copy' && node.copyText === 'Featured Gear')).toBe(true)
    expect(inventory.nodes.some((node) => node.kind === 'prop' && node.propBindings[0]?.prop === 'variant')).toBe(true)
    expect(inventory.nodes.some((node) => node.kind === 'layout' && node.layoutKind === 'grid-cols')).toBe(true)
    expect(inventory.nodes.some((node) => node.kind === 'style' && node.axis === 'color.bg')).toBe(true)

    const source = readFileSync(path.join(dir, 'components/ProductGrid.tsx'), 'utf8')
    const { stampSites } = collectLabExtraction(source, 'components/ProductGrid.tsx')
    const stamped = stampLabSource(source, 'components/ProductGrid.tsx')
    const h1Copy = stampSites.find((site) => site.copyId)
    expect(h1Copy?.copyId).toBeTruthy()
    expect(stamped).toContain(`data-lab-copy="${h1Copy?.copyId}"`)
    expect(stamped).toContain('data-lab-node=')
    expect(stamped).toContain('data-personalize-node=')
  })

  it('extracts real HomePage and ExampleForm copy, knobs, and styles', () => {
    const home = inventoryLabForFrame(repoRoot, 'HomePage')
    expect(home.nodes.some((node) => node.kind === 'knob' && node.knobName === 'PAGE_SIZE')).toBe(true)
    expect(home.nodes.some((node) => node.kind === 'copy' && node.copyText === 'Products')).toBe(true)

    const form = inventoryLabForFrame(repoRoot, 'ExampleForm')
    expect(form.nodes.some((node) => node.kind === 'copy' && node.copyAttr === 'placeholder')).toBe(true)
  })
})

describe('interpretLabSession', () => {
  it('runs deterministic mind-reader ranking and generates presets without AI keys', async () => {
    const dir = makeTempProject()
    const inventory = inventoryLabForFrame(dir, 'ProductGrid')
    const measures: LabMeasure[] = inventory.nodes.map((node) => ({
      nodeId: node.id,
      instances: node.repeat.kind === 'map' ? 4 : 1,
      areaRatio: node.kind === 'style' ? 0.35 : 0.15,
      visible: true,
      computed: {},
    }))

    const session = await interpretLabSession({
      rootDir: dir,
      inventory,
      measures,
      state: 'default',
      variants: {},
      skipAi: true,
    })

    expect(session.interpreter).toBe('heuristic')
    expect(session.controls.some((c) => c.kind === 'knob')).toBe(true)
    expect(session.controls.some((c) => c.kind === 'copy')).toBe(true)
    expect(session.controls.some((c) => c.kind === 'prop')).toBe(true)
    expect(session.controls.some((c) => c.kind === 'style')).toBe(true)
    expect(session.presets.length).toBeGreaterThan(0)
  })

  it('uses one Jev System One call and caches subsequent calls by source fingerprint', async () => {
    const dir = makeTempProject()
    writeFileSync(path.join(dir, '.env.local'), 'JEV_API=test-jev-token\n', 'utf8')
    const prevJev = process.env.JEV_API
    process.env.JEV_API = 'test-jev-token'

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        questions: Record<string, unknown>
      }
      const answers = Object.fromEntries(
        Object.keys(payload.questions).map((key, idx) => [
          key,
          { noul: idx === 0 ? 0.95 : 0.72 },
        ]),
      )
      return new Response(JSON.stringify({ answers }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    try {
      const inventory = inventoryLabForFrame(dir, 'ProductGrid')
      const measures: LabMeasure[] = inventory.nodes.map((node) => ({
        nodeId: node.id,
        instances: 2,
        areaRatio: 0.25,
        visible: true,
        computed: {},
      }))

      const first = await interpretLabSession({
        rootDir: dir,
        inventory,
        measures,
        state: 'default',
        variants: {},
      })
      expect(first.interpreter).toBe('jev')
      expect(first.cached).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const second = await interpretLabSession({
        rootDir: dir,
        inventory,
        measures,
        state: 'default',
        variants: {},
      })
      expect(second.interpreter).toBe('jev')
      expect(second.cached).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      if (prevJev === undefined) delete process.env.JEV_API
      else process.env.JEV_API = prevJev
    }
  })
})

describe('store, commit to codebase, revert, and dismantle throwaway labs', () => {
  it('stores throwaway changes, diffs & commits multi-target edits safely, reverts, and dismantles cleanly', async () => {
    const dir = makeTempProject()
    const inventory = inventoryLabForFrame(dir, 'ProductGrid')
    const measures: LabMeasure[] = inventory.nodes.map((node) => ({
      nodeId: node.id,
      instances: node.repeat.kind === 'map' ? 4 : 1,
      areaRatio: 0.3,
      visible: true,
      computed: {},
    }))
    const session = await interpretLabSession({
      rootDir: dir,
      inventory,
      measures,
      state: 'default',
      variants: {},
      maxControls: 20,
      skipAi: true,
    })

    const bgControl = session.controls.find(
      (c) => c.kind === 'style' && c.axis === 'color.bg' && c.label.includes('ProductGrid'),
    )
    const radiusControl = session.controls.find(
      (c) => c.kind === 'style' && c.axis === 'radius' && c.label.includes('ProductGrid'),
    )
    const copyControl = session.controls.find(
      (c) => c.kind === 'copy' && c.default === 'Featured Gear',
    )
    const knobControl = session.controls.find((c) => c.kind === 'knob')
    const propControl = session.controls.find((c) => c.kind === 'prop')
    const layoutControl = session.controls.find(
      (c) => c.kind === 'layout' && c.default === 'grid-cols-2',
    )

    expect(bgControl).toBeTruthy()
    expect(radiusControl).toBeTruthy()
    expect(copyControl).toBeTruthy()
    expect(knobControl).toBeTruthy()
    expect(propControl).toBeTruthy()
    expect(layoutControl).toBeTruthy()

    const edits: Record<string, string | number | boolean> = {
      [bgControl!.id]: '#f8fafc',
      [radiusControl!.id]: 16,
      [copyControl!.id]: 'Studio Picks',
      [knobControl!.id]: 8,
      [propControl!.id]: 'success',
      [layoutControl!.id]: 'grid-cols-3',
    }

    // 1. Store UI changes as a throwaway lab experiment
    const saved = saveLabExperiment(dir, {
      name: 'Studio 3-col Slate',
      frame: 'ProductGrid',
      state: 'default',
      variants: {},
      values: edits,
      sourceFingerprint: session.sourceFingerprint,
    })
    expect(saved.status).toBe('throwaway')
    expect(listLabExperiments(dir, 'ProductGrid')).toHaveLength(1)
    expect(loadLabExperiment(dir, 'ProductGrid', saved.id)?.name).toBe('Studio 3-col Slate')

    // 2. Preview exact codebase diff without mutating files
    const diff = previewLabDiff(dir, 'ProductGrid', session.controls, edits)
    expect(diff.changes).toBeGreaterThanOrEqual(5)
    expect(diff.files.some((f) => f.file === 'components/ProductGrid.tsx')).toBe(true)

    // 3. Commit updates to codebase
    const originalGrid = readFileSync(path.join(dir, 'components/ProductGrid.tsx'), 'utf8')
    const committed = commitLabChanges(dir, 'ProductGrid', session.controls, edits)
    expect(committed.filesChanged).toContain('components/ProductGrid.tsx')
    expect(committed.filesChanged).toContain('components/ui/Badge.tsx')

    const updatedGrid = readFileSync(path.join(dir, 'components/ProductGrid.tsx'), 'utf8')
    expect(updatedGrid).toContain('bg-slate-50')
    expect(updatedGrid).toContain('rounded-2xl')
    expect(updatedGrid).toContain('>Studio Picks<')
    expect(updatedGrid).toContain('const PAGE_SIZE = 8')
    expect(updatedGrid).toContain('grid-cols-3')

    const updatedBadge = readFileSync(path.join(dir, 'components/ui/Badge.tsx'), 'utf8')
    expect(updatedBadge).toContain("variant = 'success'")

    // 4. Revert snapshot restores original source
    const restored = revertLabSnapshot(dir, committed.snapshotId)
    expect(restored).toContain('components/ProductGrid.tsx')
    expect(readFileSync(path.join(dir, 'components/ProductGrid.tsx'), 'utf8')).toBe(originalGrid)

    // 5. Dismantle throwaway labs removes .atelier/labs cleanly
    const dismantled = dismantleLabs(dir, { all: true })
    expect(dismantled.removedExperiments).toBe(1)
    expect(listLabExperiments(dir)).toHaveLength(0)
    expect(existsSync(path.join(dir, '.atelier/labs'))).toBe(false)
  })
})
