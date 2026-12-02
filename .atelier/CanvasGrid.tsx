import { useEffect, useMemo, useRef, useState } from 'react'
import type { RegistryEntry, StateKey } from '@/.atelier/registry/types'
import type { VariantKey, VariantValues } from './variants'
import FigmaCanvas, { type CanvasRect, type FigmaCanvasHandle } from './FigmaCanvas'
import { useFrozenSnapshots, type SnapshotTask } from './SnapshotRenderer'

interface CanvasGridProps {
  entries: RegistryEntry[]
  variants: VariantValues
  selectedFrameName?: string
  focusRequest?: { frameName: string; seq: number } | null
  onSelectFrame?: (frameName: string, stateKey: StateKey) => void
  onOpenFrame?: (frameName: string, stateKey: StateKey) => void
}

interface PlacedArtboard {
  entry: RegistryEntry
  stateKey: StateKey
  taskKey: string
  x: number
  y: number
  width: number
  height: number
}

const PAD_X = 48
const PAD_Y = 56
const COL_GAP = 88
const ROW_GAP = 96
const MAX_ROW_WIDTH = 1680
const PLACEHOLDER_W = 320
const PLACEHOLDER_H = 180

function visibleVariantsFor(
  entry: RegistryEntry,
  variants: VariantValues,
): Partial<VariantValues> {
  const keys = (entry.variants ?? []) as readonly VariantKey[]
  return Object.fromEntries(keys.map((k) => [k, variants[k]])) as Partial<VariantValues>
}

function serializeVisibleVariants(
  entry: RegistryEntry,
  variants: VariantValues,
): string {
  const keys = (entry.variants ?? []) as readonly VariantKey[]
  return keys.map((k) => `${k}=${variants[k]}`).join(',')
}

export default function CanvasGrid({
  entries,
  variants,
  selectedFrameName,
  focusRequest,
  onSelectFrame,
  onOpenFrame,
}: CanvasGridProps) {
  const canvasRef = useRef<FigmaCanvasHandle>(null)
  const [stateOverrides, setStateOverrides] = useState<Record<string, StateKey>>({})
  const lastFocusedSeq = useRef<number>(-1)

  const resolvedStates = useMemo(() => {
    const map: Record<string, StateKey> = {}
    for (const entry of entries) {
      const keys = Object.keys(entry.states)
      const override = stateOverrides[entry.name]
      map[entry.name] = override && entry.states[override] ? override : keys[0] ?? ''
    }
    return map
  }, [entries, stateOverrides])

  const tasks: SnapshotTask[] = useMemo(
    () =>
      entries
        .filter((entry) => Boolean(resolvedStates[entry.name]))
        .map((entry) => {
          const stateKey = resolvedStates[entry.name]
          const vSig = serializeVisibleVariants(entry, variants)
          const visible = visibleVariantsFor(entry, variants)
          return {
            key: `frame::${entry.name}::${stateKey}::${vSig}`,
            render: () => entry.states[stateKey].render({ variants: visible }),
          }
        }),
    [entries, resolvedStates, variants],
  )

  const { snapshots, stage } = useFrozenSnapshots(tasks)

  const { artboards, contentWidth, contentHeight, initialReady } = useMemo(() => {
    const placed: PlacedArtboard[] = []
    let cursorX = PAD_X
    let cursorY = PAD_Y
    let rowMaxH = 0
    let maxRight = PAD_X

    for (const entry of entries) {
      const stateKey = resolvedStates[entry.name]
      if (!stateKey) continue
      const vSig = serializeVisibleVariants(entry, variants)
      const taskKey = `frame::${entry.name}::${stateKey}::${vSig}`
      const snap = snapshots[taskKey]
      const width = snap?.width ?? PLACEHOLDER_W
      const height = snap?.height ?? PLACEHOLDER_H

      if (cursorX > PAD_X && cursorX + width > PAD_X + MAX_ROW_WIDTH) {
        cursorX = PAD_X
        cursorY += rowMaxH + ROW_GAP
        rowMaxH = 0
      }

      placed.push({
        entry,
        stateKey,
        taskKey,
        x: cursorX,
        y: cursorY,
        width,
        height,
      })

      cursorX += width + COL_GAP
      maxRight = Math.max(maxRight, cursorX - COL_GAP)
      rowMaxH = Math.max(rowMaxH, height)
    }

    const totalW = maxRight + PAD_X
    const totalH = cursorY + rowMaxH + PAD_Y
    const allMeasured = tasks.every((t) => Boolean(snapshots[t.key]))

    return {
      artboards: placed,
      contentWidth: totalW,
      contentHeight: totalH,
      initialReady: allMeasured,
    }
  }, [entries, resolvedStates, variants, snapshots, tasks])

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastFocusedSeq.current) return
    const match = artboards.find((a) => a.entry.name === focusRequest.frameName)
    if (!match) return
    // Wait until the target artboard's snapshot has settled so its coordinates are final
    if (!snapshots[match.taskKey]) return

    lastFocusedSeq.current = focusRequest.seq
    const focusBounds: CanvasRect = {
      x: Math.max(0, match.x - 40),
      y: Math.max(0, match.y - 48),
      width: match.width + 80,
      height: match.height + 80,
    }
    canvasRef.current?.focusRect(focusBounds)
  }, [focusRequest, artboards, snapshots])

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
        contentWidth={contentWidth}
        contentHeight={contentHeight}
        fitKey="frames-canvas"
        readyToFit={initialReady}
      >
        {artboards.map(({ entry, stateKey, taskKey, x, y, width, height }) => {
          const snap = snapshots[taskKey]
          const stateKeys = Object.keys(entry.states)
          const isSelected = selectedFrameName === entry.name

          return (
            <div
              key={entry.name}
              style={{ position: 'absolute', left: x, top: y, width }}
            >
              {/* Subtle Figma-style artboard label + inline state switcher */}
              <div
                data-canvas-interactive="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="mb-1.5 flex items-center gap-1.5 whitespace-nowrap"
              >
                <button
                  type="button"
                  onClick={() => onSelectFrame?.(entry.name, stateKey)}
                  onDoubleClick={() => onOpenFrame?.(entry.name, stateKey)}
                  title="Click to select · Double-click to open live frame"
                  className={`truncate text-[11px] font-medium transition-colors ${
                    isSelected
                      ? 'text-[#0d99ff]'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  {entry.name}
                </button>

                {stateKeys.length > 1 && (
                  <>
                    <span aria-hidden="true" className="text-[10px] text-gray-300">/</span>
                    <select
                      aria-label={`${entry.name} state`}
                      value={stateKey}
                      onChange={(e) => {
                        const nextState = e.target.value
                        setStateOverrides((prev) => ({
                          ...prev,
                          [entry.name]: nextState,
                        }))
                        onSelectFrame?.(entry.name, nextState)
                      }}
                      className="cursor-pointer rounded bg-transparent px-1 py-0 text-[11px] text-gray-400 transition-colors hover:bg-black/5 hover:text-gray-700 focus:outline-none"
                    >
                      {stateKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>

              {/* Raw UI artboard — frozen DOM snapshot */}
              <div
                onClick={() => onSelectFrame?.(entry.name, stateKey)}
                onDoubleClick={() => onOpenFrame?.(entry.name, stateKey)}
                title="Double-click to open live frame"
                style={{ width, height }}
                className={`relative transition-shadow ${
                  isSelected
                    ? 'ring-2 ring-[#0d99ff] ring-offset-2 ring-offset-[#f5f5f5]'
                    : 'hover:ring-1 hover:ring-[#0d99ff]/50 hover:ring-offset-1 hover:ring-offset-[#f5f5f5]'
                }`}
              >
                {snap ? (
                  <div
                    className="pointer-events-none"
                    dangerouslySetInnerHTML={{ __html: snap.html }}
                  />
                ) : (
                  <div
                    style={{ width, height }}
                    className="animate-pulse rounded-lg bg-gray-200/70"
                  />
                )}
              </div>
            </div>
          )
        })}
      </FigmaCanvas>
    </>
  )
}
