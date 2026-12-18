import type { StateKey } from './registry/types'
import { viewportSize, type FrameInfo } from './runtime/protocol'
import { describeValue, variantAxes, type PartialVariants, type VariantKey, type VariantValues } from './variants'

/**
 * Layout for the frames canvas, modelled on how design systems lay out
 * component sets in Figma:
 *
 * - Every frame is a component set: a titled container holding *all* of its
 *   variants at once, never one variant behind a picker.
 * - Variants form a labelled matrix. The last property (states) runs across as
 *   columns with headers on top; the other properties (the variant axes the
 *   frame opts into) run down as rows with labels on the left.
 * - Sets are grouped into sections by category, like pages/sections of a
 *   sticker sheet, and flow left to right inside each section.
 *
 * Pure geometry, independent of captures (A12): every cell of a frame has the
 * same fixed box (from the frame's viewport), and thumbnails scale to fit it.
 * The canvas can be shown and navigated before any capture finishes, and
 * nothing moves when captures arrive.
 */

export const LAYOUT = {
  pad: 64,
  sectionGap: 112,
  sectionTitle: 40,
  setGapX: 72,
  setGapY: 88,
  setTitle: 28,
  setPad: 28,
  cellGap: 32,
  columnHeader: 28,
  rowLabel: 112,
  maxSectionWidth: 1800,
  cell: { width: 320, height: 200 },
  maxRows: 8,
} as const

export interface Size {
  width: number
  height: number
}

export interface CanvasCell {
  stateKey: StateKey
  variants: PartialVariants
  taskKey: string
  x: number
  y: number
  width: number
  height: number
}

export interface CanvasSet {
  entry: FrameInfo
  /** Container box (dashed border), excluding the title above it. */
  x: number
  y: number
  width: number
  height: number
  columns: { stateKey: StateKey; label: string; x: number; width: number }[]
  rows: { label: string; y: number; height: number }[]
  /** Axis names shown in the corner above the row labels, e.g. "Auth". */
  rowAxisLabel: string
  cells: CanvasCell[]
  omittedRows: number
}

export interface CanvasSection {
  category: string
  x: number
  y: number
}

export interface CanvasLayout {
  sections: CanvasSection[]
  sets: CanvasSet[]
  width: number
  height: number
}

/** Fixed cell box of a frame: 320×200, or the aspect ratio of its `meta.viewport`. */
export function cellBox(entry: Pick<FrameInfo, 'viewport'>): Size {
  const viewport = viewportSize(entry.viewport)
  if (!viewport) return { ...LAYOUT.cell }
  const width = viewport.width <= 480 ? 180 : viewport.width <= 900 ? 240 : LAYOUT.cell.width
  return { width, height: Math.round((width * viewport.height) / viewport.width) }
}

export function stateLabel(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export function cellTaskKey(entry: FrameInfo, stateKey: StateKey, variants: PartialVariants): string {
  const signature = Object.entries(variants)
    .map(([axis, value]) => `${axis}=${value}`)
    .join(',')
  return `frame::${entry.name}::${stateKey}::${signature}`
}

/** One row per combination of the frame's variant axes (capped), or a single row without axes. */
export function variantRows(entry: FrameInfo, maxRows: number = LAYOUT.maxRows): { rows: PartialVariants[]; omitted: number } {
  const axes = (entry.axes as readonly VariantKey[]).filter((axis) => axis in variantAxes)
  let combos: PartialVariants[] = [{}]
  for (const axis of axes) {
    const values = variantAxes[axis].values.map((v) => v.value)
    combos = combos.flatMap((combo) => values.map((value) => ({ ...combo, [axis]: value })))
  }
  return { rows: combos.slice(0, maxRows), omitted: Math.max(0, combos.length - maxRows) }
}

function rowLabel(variants: PartialVariants): string {
  return (Object.entries(variants) as [VariantKey, VariantValues[VariantKey]][])
    .map(([axis, value]) => describeValue(axis, value)?.label ?? String(value))
    .join(' · ')
}

function layoutSet(entry: FrameInfo): Omit<CanvasSet, 'x' | 'y'> & { offsets: true } {
  const stateKeys = Object.keys(entry.states)
  const { rows, omitted } = variantRows(entry)
  const showRowLabels = rows.length > 1 || Object.keys(rows[0]).length > 0
  const box = cellBox(entry)
  const sizeOf = (_stateKey: StateKey, _variants: PartialVariants) => box

  const colWidths = stateKeys.map((state) => Math.max(...rows.map((row) => sizeOf(state, row).width)))
  const rowHeights = rows.map((row) => Math.max(...stateKeys.map((state) => sizeOf(state, row).height)))

  const left = LAYOUT.setPad + (showRowLabels ? LAYOUT.rowLabel : 0)
  const top = LAYOUT.setPad + LAYOUT.columnHeader

  const columns: CanvasSet['columns'] = []
  let x = left
  stateKeys.forEach((stateKey, i) => {
    columns.push({ stateKey, label: stateLabel(stateKey), x, width: colWidths[i] })
    x += colWidths[i] + LAYOUT.cellGap
  })

  const rowBoxes: CanvasSet['rows'] = []
  const cells: CanvasCell[] = []
  let y = top
  rows.forEach((row, r) => {
    rowBoxes.push({ label: rowLabel(row), y, height: rowHeights[r] })
    stateKeys.forEach((stateKey, c) => {
      const size = sizeOf(stateKey, row)
      cells.push({ stateKey, variants: row, taskKey: cellTaskKey(entry, stateKey, row), x: columns[c].x, y, width: size.width, height: size.height })
    })
    y += rowHeights[r] + LAYOUT.cellGap
  })

  const axisNames = Object.keys(rows[0]).map((axis) => variantAxes[axis as VariantKey].label)
  return {
    offsets: true,
    entry,
    width: x - LAYOUT.cellGap + LAYOUT.setPad,
    height: y - LAYOUT.cellGap + LAYOUT.setPad,
    columns,
    rows: rowBoxes,
    rowAxisLabel: axisNames.join(' · '),
    cells,
    omittedRows: omitted,
  }
}

function shift(set: ReturnType<typeof layoutSet>, dx: number, dy: number): CanvasSet {
  const { offsets: _offsets, ...rest } = set
  return {
    ...rest,
    x: dx,
    y: dy,
    columns: set.columns.map((c) => ({ ...c, x: c.x + dx })),
    rows: set.rows.map((r) => ({ ...r, y: r.y + dy })),
    cells: set.cells.map((cell) => ({ ...cell, x: cell.x + dx, y: cell.y + dy })),
  }
}

interface SectionBlock {
  category: string
  width: number
  height: number
  /** Sets positioned relative to the block's top-left corner. */
  sets: CanvasSet[]
}

function layoutSection(category: string, group: readonly FrameInfo[]): SectionBlock {
  const sets: CanvasSet[] = []
  let rowTop: number = LAYOUT.sectionTitle
  let cursorX = 0
  let rowHeight = 0
  let width = 0
  for (const entry of group) {
    const set = layoutSet(entry)
    if (cursorX > 0 && cursorX + set.width > LAYOUT.maxSectionWidth) {
      cursorX = 0
      rowTop += rowHeight + LAYOUT.setGapY
      rowHeight = 0
    }
    sets.push(shift(set, cursorX, rowTop + LAYOUT.setTitle))
    width = Math.max(width, cursorX + set.width)
    cursorX += set.width + LAYOUT.setGapX
    rowHeight = Math.max(rowHeight, LAYOUT.setTitle + set.height)
  }
  return { category, width, height: rowTop + rowHeight, sets }
}

function offset(set: CanvasSet, dx: number, dy: number): CanvasSet {
  return {
    ...set,
    x: set.x + dx,
    y: set.y + dy,
    columns: set.columns.map((c) => ({ ...c, x: c.x + dx })),
    rows: set.rows.map((r) => ({ ...r, y: r.y + dy })),
    cells: set.cells.map((cell) => ({ ...cell, x: cell.x + dx, y: cell.y + dy })),
  }
}

/**
 * Sections flow left to right and wrap, like sections spread over a Figma
 * page. The wrap width aims for a landscape canvas (about 16:10) so the
 * initial zoom-to-fit stays readable instead of producing one tall column.
 */
export function layoutCanvas(entries: readonly FrameInfo[]): CanvasLayout {
  const byCategory = new Map<string, FrameInfo[]>()
  for (const entry of entries) {
    const list = byCategory.get(entry.category) ?? []
    list.push(entry)
    byCategory.set(entry.category, list)
  }
  const blocks = [...byCategory].map(([category, group]) => layoutSection(category, group))

  const area = blocks.reduce((sum, b) => sum + (b.width + LAYOUT.sectionGap) * (b.height + LAYOUT.sectionGap), 0)
  const widest = blocks.reduce((max, b) => Math.max(max, b.width), 0)
  // Greedy wrapping leaves gaps, so aim wider than the target ratio.
  const wrapWidth = Math.max(widest, Math.sqrt(area * 2.6))

  const sections: CanvasSection[] = []
  const sets: CanvasSet[] = []
  let cursorX = 0
  let rowTop = 0
  let rowHeight = 0
  let width = 0
  for (const block of blocks) {
    if (cursorX > 0 && cursorX + block.width > wrapWidth) {
      cursorX = 0
      rowTop += rowHeight + LAYOUT.sectionGap
      rowHeight = 0
    }
    const dx = LAYOUT.pad + cursorX
    const dy = LAYOUT.pad + rowTop
    sections.push({ category: block.category, x: dx, y: dy })
    for (const set of block.sets) sets.push(offset(set, dx, dy))
    width = Math.max(width, cursorX + block.width)
    cursorX += block.width + LAYOUT.sectionGap
    rowHeight = Math.max(rowHeight, block.height)
  }

  return {
    sections,
    sets,
    width: width + LAYOUT.pad * 2,
    height: rowTop + rowHeight + LAYOUT.pad * 2,
  }
}
