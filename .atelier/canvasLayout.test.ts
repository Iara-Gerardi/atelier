import { describe, expect, it, vi } from 'vitest'
import type { FrameInfo } from './runtime/protocol'
vi.mock('./variants', () => import('../test/helpers/variantsMock'))

import { cellTaskKey, layoutCanvas, LAYOUT, variantRows } from './canvasLayout'

const frame = (name: string, category: string, states: string[], axes: string[] = []): FrameInfo => ({
  name, category, tags: [], variants: axes, axes, file: `${name}.frame.tsx`,
  states: Object.fromEntries(states.map((state) => [state, {}])),
})
const button = frame('Button', 'UI', ['primary', 'secondary', 'disabled'])
const form = frame('Form', 'Forms', ['idle', 'error'], ['auth'])
const badge = frame('Badge', 'UI', ['default'])

describe('frames canvas layout', () => {
  it('puts every state of a frame in one set, one column per state', () => {
    const layout = layoutCanvas([button], () => ({ width: 100, height: 40 }))
    const [set] = layout.sets
    expect(set.columns.map((c) => c.stateKey)).toEqual(['primary', 'secondary', 'disabled'])
    expect(set.cells).toHaveLength(3)
    expect(new Set(set.cells.map((c) => c.y)).size).toBe(1)
    expect(set.columns[1].x - set.columns[0].x).toBe(100 + LAYOUT.cellGap)
  })

  it('adds one row per value of each variant axis the frame opts into', () => {
    const { rows } = variantRows(form)
    expect(rows.length).toBeGreaterThan(1)
    const [set] = layoutCanvas([form], () => ({ width: 200, height: 80 })).sets
    expect(set.rows).toHaveLength(rows.length)
    expect(set.cells).toHaveLength(rows.length * 2)
    expect(set.rowAxisLabel).toBe('Auth')
    expect(set.cells[0].taskKey).toBe(cellTaskKey(form, 'idle', rows[0]))
  })

  it('sizes columns and rows by their largest cell', () => {
    const sizes: Record<string, { width: number; height: number }> = {
      [cellTaskKey(button, 'primary', {})]: { width: 300, height: 50 },
      [cellTaskKey(button, 'secondary', {})]: { width: 80, height: 120 },
    }
    const [set] = layoutCanvas([button], (key) => sizes[key] ?? { width: 10, height: 10 }).sets
    expect(set.columns[0].width).toBe(300)
    expect(set.rows[0].height).toBe(120)
  })

  it('groups sets into sections by category and keeps everything from overlapping', () => {
    const layout = layoutCanvas([button, form, badge], () => ({ width: 120, height: 60 }))
    expect(layout.sections.map((s) => s.category)).toEqual(['UI', 'Forms'])
    const [b, badgeSet] = ['Button', 'Badge'].map((n) => layout.sets.find((s) => s.entry.name === n)!)
    expect(badgeSet.y).toBe(b.y)
    expect(badgeSet.x).toBeGreaterThanOrEqual(b.x + b.width + LAYOUT.setGapX)
    const boxes = layout.sets.map((s) => ({ x0: s.x, y0: s.y - LAYOUT.setTitle, x1: s.x + s.width, y1: s.y + s.height }))
    for (const a of boxes) for (const c of boxes) {
      if (a === c) continue
      expect(a.x1 <= c.x0 || c.x1 <= a.x0 || a.y1 <= c.y0 || c.y1 <= a.y0).toBe(true)
    }
    for (const s of layout.sets) {
      expect(s.x + s.width).toBeLessThanOrEqual(layout.width)
      expect(s.y + s.height).toBeLessThanOrEqual(layout.height)
    }
  })

  it('spreads many sections into a landscape canvas instead of one tall column', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...button, name: `B${i}`, category: `C${i}` }))
    const layout = layoutCanvas(many, () => ({ width: 120, height: 60 }))
    expect(layout.width).toBeGreaterThan(layout.height)
  })
})
