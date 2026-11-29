import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractStyleNodes } from './extract'
import { buildPersonalizeSession, clusterGroups } from './group'
import { inventoryForFrame } from './inventory'
import type { Measure, StyleNode } from './schema'
import { stampPersonalizeSource } from './stamp'

const root = path.resolve(import.meta.dirname, '../../..')

function visible(nodeId: string, areaRatio: number, instances = 1): Measure {
  return { nodeId, instances, areaRatio, visible: true, computed: {} }
}

describe('extractStyleNodes', () => {
  it('reads literal classes and a variant prop map', () => {
    const source = `
      type Variant = 'default' | 'success'
      const variantClasses: Record<Variant, string> = {
        default: 'bg-indigo-50 text-indigo-700',
        success: 'bg-green-50 text-green-700',
      }
      export function Badge({ variant = 'default' }: { variant?: Variant }) {
        return <span className={\`rounded-full px-2 text-xs \${variantClasses[variant]}\`}>ok</span>
      }
    `
    const nodes = extractStyleNodes(source, 'components/ui/Badge.tsx')
    const span = nodes.find((node) => node.tag === 'span')
    expect(span?.axes).toEqual(['space.padding', 'type.size'])
    expect(span?.propBindings[0]?.prop).toBe('variant')
    expect(span?.propBindings[0]?.covers).toEqual(['color.bg', 'color.text'])
    expect(span?.axes).not.toContain('radius')
  })

  it('marks elements inside a map', () => {
    const source = `
      export function List({ items }: { items: string[] }) {
        return <div className="flex flex-col gap-2">{items.map((item) => <span key={item} className="text-sm text-gray-900">{item}</span>)}</div>
      }
    `
    const nodes = extractStyleNodes(source, 'components/List.tsx')
    expect(nodes.find((node) => node.tag === 'span')?.repeat).toEqual({ kind: 'map', expression: 'items' })
    expect(nodes.find((node) => node.tag === 'div')?.axes).toEqual(['space.gap'])
    expect(nodes.find((node) => node.tag === 'div')?.layout).toEqual(['flex', 'flex-col'])
  })
})

describe('stampPersonalizeSource', () => {
  it('stamps the same id the extractor assigns', () => {
    const source = `export function Card() {\n  return <div className="rounded-xl border border-gray-200 bg-white">Hi</div>\n}\n`
    const stamped = stampPersonalizeSource(source, 'components/Card.tsx')
    const id = extractStyleNodes(source, 'components/Card.tsx').find((node) => node.tag === 'div')?.id
    expect(id).toBeTruthy()
    expect(stamped).toContain(`data-personalize-node="${id}"`)
    expect(stamped).toContain('bg-white')
  })
})

describe('buildPersonalizeSession', () => {
  it('keeps one control per owner before a second axis, and prefers an existing prop', () => {
    const card: StyleNode = {
      id: 'style:card',
      file: 'components/HomeCard.tsx',
      line: 6,
      owner: 'HomeCard',
      tag: 'div',
      intrinsic: true,
      classLiteral: 'rounded-xl border border-gray-200 bg-white',
      classExpr: null,
      axes: ['color.bg', 'color.border', 'radius'],
      layout: [],
      propBindings: [],
      repeat: { kind: 'once' },
    }
    const badge: StyleNode = {
      id: 'style:badge',
      file: 'components/ui/Badge.tsx',
      line: 20,
      owner: 'Badge',
      tag: 'span',
      intrinsic: true,
      classLiteral: 'px-2 text-xs',
      classExpr: null,
      axes: ['type.size', 'space.padding'],
      layout: [],
      propBindings: [
        {
          prop: 'variant',
          kind: 'enum-map',
          values: ['default', 'success'],
          map: { default: 'bg-indigo-50 text-indigo-700', success: 'bg-green-50 text-green-700' },
          covers: ['color.bg', 'color.text'],
        },
      ],
      repeat: { kind: 'once' },
    }
    const session = buildPersonalizeSession({
      inventory: { schemaVersion: 1, frame: 'HomePage', sourceFingerprint: 'abc', nodes: [card, badge] },
      measures: [visible('style:card', 0.4, 6), visible('style:badge', 0.05, 6)],
      frameArea: 1000,
      state: 'success',
      variants: {},
      options: { maxControls: 2 },
    })
    expect(session.controls.map((control) => control.label)).toEqual(['HomeCard background', 'Badge variant'])
    expect(session.controls[0]?.binding.commit).toBe('element-class')
    expect(session.controls[0]?.instances).toBe(6)
    expect(session.controls[1]?.binding).toMatchObject({ commit: 'existing-prop', passDown: true, prop: 'variant' })
    expect(session.controls[1]?.widget).toBe('segmented')
  })

  it('rejects layout-only nodes', () => {
    const source = readFileSync(path.join(root, 'components/HomePage/components/CardGrid.tsx'), 'utf8')
    const groups = clusterGroups(extractStyleNodes(source, 'components/HomePage/components/CardGrid.tsx'))
    expect(groups.some((group) => group.label === 'CardGrid gap' && !group.rejected)).toBe(true)
    expect(groups.some((group) => group.rejected === 'layout' && group.binding.reason.includes('flex-col'))).toBe(true)
  })
})

describe('inventoryForFrame', () => {
  it('follows HomePage into HomeCard and Badge', () => {
    const inventory = inventoryForFrame(root, 'HomePage')
    const files = new Set(inventory.nodes.map((node) => node.file))
    expect(files.has('components/HomePage/components/HomeCard.tsx')).toBe(true)
    expect(files.has('components/ui/Badge.tsx')).toBe(true)
    expect(inventory.nodes.some((node) => node.owner === 'HomeCard' && node.axes.includes('color.bg'))).toBe(true)
    expect(inventory.nodes.some((node) => node.owner === 'Badge' && node.propBindings.some((binding) => binding.prop === 'variant'))).toBe(true)
  })
})
