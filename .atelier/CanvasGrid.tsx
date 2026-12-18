import { useEffect, useMemo, useRef, useState } from 'react'
import type { StateKey } from './registry/types'
import type { FrameInfo } from './runtime/protocol'
import FrozenThumb from './host/FrozenThumb'
import type { PartialVariants, VariantValues } from './variants'
import FigmaCanvas, { type CanvasRect, type FigmaCanvasHandle } from './FigmaCanvas'
import { snapshotKey, useFrameVersions, useFrozenSnapshots, type SnapshotTask, type Thumbnail } from './SnapshotRenderer'
import { layoutCanvas, LAYOUT, type CanvasSet } from './canvasLayout'

function intersects(a: CanvasRect, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

interface CanvasGridProps {
  entries: FrameInfo[]
  /** Current global variant values; the selected cell is the one in the matching row. */
  variants: VariantValues
  selectedFrameName?: string
  selectedStateKey?: StateKey
  focusRequest?: { frameName: string; seq: number } | null
  onSelectFrame?: (frameName: string, stateKey: StateKey, variants?: PartialVariants) => void
  /** Open the live frame; `variants` are the values of the cell's row. */
  onOpenFrame?: (frameName: string, stateKey: StateKey, variants: PartialVariants) => void
}

/** Figma's component purple, used for component sets and their titles. */
const SET_COLOR = '#9747FF'
const SELECT_COLOR = '#0d99ff'

function ComponentSetIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      <path d="M6 0.8 8.2 3 6 5.2 3.8 3Zm0 6L8.2 9 6 11.2 3.8 9ZM3 3.8 5.2 6 3 8.2 0.8 6Zm6 0L11.2 6 9 8.2 6.8 6Z" fill={SET_COLOR} />
    </svg>
  )
}

/**
 * Frames canvas laid out like a Figma sticker sheet: one component set per
 * frame showing every state (columns) for every value of the variant axes it
 * opts into (rows), grouped into sections by category. See canvasLayout.ts.
 */
export default function CanvasGrid({
  entries,
  variants,
  selectedFrameName,
  selectedStateKey,
  focusRequest,
  onSelectFrame,
  onOpenFrame,
}: CanvasGridProps) {
  const canvasRef = useRef<FigmaCanvasHandle>(null)
  const lastFocusedSeq = useRef<number>(-1)

  const layout = useMemo(() => layoutCanvas(entries), [entries])
  const versions = useFrameVersions()
  const [visibleRect, setVisibleRect] = useState<CanvasRect | null>(null)

  // Snapshot key per cell: data version, state, the cell's variant values, viewport.
  const snapshotKeys = useMemo(() => {
    const keys: Record<string, string> = {}
    for (const set of layout.sets) {
      for (const cell of set.cells) {
        keys[cell.taskKey] = snapshotKey(set.entry, cell.stateKey, { ...variants, ...cell.variants } as Record<string, string>)
      }
    }
    return keys
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, variants, versions])

  // Cells in view first, then the selected frame, then the rest in layout order (A12).
  const tasks: SnapshotTask[] = useMemo(
    () =>
      layout.sets.flatMap((set) =>
        set.cells.map((cell) => ({
          key: snapshotKeys[cell.taskKey],
          frame: set.entry,
          state: cell.stateKey,
          variants: { ...variants, ...cell.variants } as Record<string, string>,
          priority: visibleRect && intersects(visibleRect, cell) ? 0 : set.entry.name === selectedFrameName ? 1 : 2,
        })),
      ),
    [layout, snapshotKeys, variants, visibleRect, selectedFrameName],
  )

  const { results, stage, retry } = useFrozenSnapshots(tasks)
  const done = tasks.filter((t) => results[t.key]?.final || results[t.key]?.exhausted).length

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastFocusedSeq.current) return
    const set = layout.sets.find((s) => s.entry.name === focusRequest.frameName)
    if (!set) return
    lastFocusedSeq.current = focusRequest.seq
    const bounds: CanvasRect = {
      x: Math.max(0, set.x - 40),
      y: Math.max(0, set.y - LAYOUT.setTitle - 40),
      width: set.width + 80,
      height: set.height + LAYOUT.setTitle + 80,
    }
    canvasRef.current?.focusRect(bounds)
  }, [focusRequest, layout])

  if (entries.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#f5f5f5] text-sm text-gray-400">
        No frames registered.
      </div>
    )
  }

  return (
    <>
      {stage}
      <FigmaCanvas
        canvasRef={canvasRef}
        contentWidth={layout.width}
        contentHeight={layout.height}
        fitKey="frames-canvas"
        onVisibleRectChange={setVisibleRect}
      >
        <div
          data-canvas-interactive="true"
          role="status"
          aria-live="polite"
          style={{ position: 'absolute', left: LAYOUT.pad, top: 16 }}
          className="text-[11px] whitespace-nowrap text-gray-400"
        >
          {done < tasks.length ? `Capturing thumbnails… ${done}/${tasks.length}` : `${tasks.length} thumbnails`}
        </div>
        {layout.sections.map((section) => (
          <div
            key={section.category}
            style={{ position: 'absolute', left: section.x, top: section.y }}
            className="text-sm font-semibold uppercase tracking-wider whitespace-nowrap text-gray-400"
          >
            {section.category}
          </div>
        ))}
        {layout.sets.map((set) => (
          <ComponentSet
            key={set.entry.name}
            set={set}
            results={results}
            snapshotKeys={snapshotKeys}
            onRetry={retry}
            selected={selectedFrameName === set.entry.name}
            selectedStateKey={selectedStateKey}
            variants={variants}
            onSelectFrame={onSelectFrame}
            onOpenFrame={onOpenFrame}
          />
        ))}
      </FigmaCanvas>
    </>
  )
}

interface ComponentSetProps {
  set: CanvasSet
  results: Record<string, Thumbnail>
  snapshotKeys: Record<string, string>
  onRetry: (key: string) => void
  selected: boolean
  selectedStateKey?: StateKey
  variants: VariantValues
  onSelectFrame?: CanvasGridProps['onSelectFrame']
  onOpenFrame?: CanvasGridProps['onOpenFrame']
}

function ComponentSet({ set, results, snapshotKeys, onRetry, selected, selectedStateKey, variants, onSelectFrame, onOpenFrame }: ComponentSetProps) {
  const { entry } = set
  const firstState = set.columns[0]?.stateKey ?? ''
  const hasRowLabels = set.rowAxisLabel !== '' || set.rows.length > 1
  const labelX = set.x + LAYOUT.setPad

  return (
    <>
      {/* Set title, like a Figma component set name above its dashed frame */}
      <button
        type="button"
        data-canvas-interactive="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onSelectFrame?.(entry.name, selected && selectedStateKey ? selectedStateKey : firstState)}
        onDoubleClick={() => onOpenFrame?.(entry.name, firstState, set.cells[0]?.variants ?? {})}
        title="Click to select · Double-click to open the live frame"
        style={{ position: 'absolute', left: set.x, top: set.y - LAYOUT.setTitle, height: LAYOUT.setTitle - 8, color: SET_COLOR }}
        className="flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap hover:underline"
      >
        <ComponentSetIcon />
        {entry.name}
        {entry.tags && entry.tags.length > 0 && (
          <span className="font-normal text-gray-400">· {entry.tags.join(', ')}</span>
        )}
      </button>

      <div
        aria-label={`${entry.name} component set`}
        style={{
          position: 'absolute',
          left: set.x,
          top: set.y,
          width: set.width,
          height: set.height,
          borderColor: SET_COLOR,
          borderStyle: 'dashed',
          borderWidth: selected ? 2 : 1,
        }}
        className="rounded-md bg-white"
      />

      {hasRowLabels && set.rowAxisLabel && (
        <div
          style={{ position: 'absolute', left: labelX, top: set.y + LAYOUT.setPad, color: SET_COLOR }}
          className="text-[11px] font-medium whitespace-nowrap"
        >
          {set.rowAxisLabel}
        </div>
      )}

      {set.columns.map((col) => (
        <div
          key={col.stateKey}
          title={entry.states[col.stateKey]?.description}
          style={{ position: 'absolute', left: col.x, top: set.y + LAYOUT.setPad, width: col.width }}
          className="truncate text-[11px] font-medium text-gray-500"
        >
          {col.label}
        </div>
      ))}

      {hasRowLabels &&
        set.rows.map((row) => (
          <div
            key={row.label}
            title={row.label}
            style={{ position: 'absolute', left: labelX, top: row.y, width: LAYOUT.rowLabel - 16 }}
            className="truncate text-[11px] text-gray-500"
          >
            {row.label}
          </div>
        ))}

      {set.cells.map((cell) => {
        const key = snapshotKeys[cell.taskKey]
        const result = results[key]
        const isSelected =
          selected &&
          selectedStateKey === cell.stateKey &&
          Object.entries(cell.variants).every(([axis, value]) => variants[axis as keyof VariantValues] === value)
        const label = [entry.name, cell.stateKey, ...Object.values(cell.variants)].join(' · ')
        return (
          <div key={cell.taskKey} style={{ position: 'absolute', left: cell.x, top: cell.y, width: cell.width, height: cell.height }}>
            <button
              type="button"
              aria-label={label}
              aria-pressed={isSelected}
              onClick={() => onSelectFrame?.(entry.name, cell.stateKey, cell.variants)}
              onDoubleClick={() => onOpenFrame?.(entry.name, cell.stateKey, cell.variants)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                onOpenFrame?.(entry.name, cell.stateKey, cell.variants)
              }}
              title={`${entry.name} · ${cell.stateKey}${result && result.diagnosis.kind !== 'ready' ? ` — ${result.diagnosis.detail}` : ''} — Enter or double-click to open`}
              style={{ width: cell.width, height: cell.height, outline: isSelected ? `2px solid ${SELECT_COLOR}` : undefined, outlineOffset: 4 }}
              className={`block p-0 text-left ${isSelected ? '' : 'hover:outline hover:outline-1 hover:outline-offset-4 hover:outline-[#0d99ff]/60'}`}
            >
              <FrozenThumb result={result} box={cell} label={label} />
            </button>
            {result?.exhausted && (
              <button
                type="button"
                data-canvas-interactive="true"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onRetry(key)}
                title="Capture this thumbnail again"
                className="absolute right-1.5 bottom-1.5 rounded bg-white/95 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 shadow hover:bg-gray-100"
              >
                Retry
              </button>
            )}
          </div>
        )
      })}

      {set.omittedRows > 0 && (
        <div
          style={{ position: 'absolute', left: set.x, top: set.y + set.height + 6 }}
          className="text-[11px] whitespace-nowrap text-gray-400"
        >
          +{set.omittedRows} more variant combinations not shown
        </div>
      )}
    </>
  )
}
