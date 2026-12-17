import { useMemo } from 'react'
import { registry } from './registry'
import type { RegistryEntry, SceneEntry, SceneNode, StateKey } from './registry/types'
import type { VariantKey, VariantValues } from './variants'
import FigmaCanvas from './FigmaCanvas'
import { useFrozenSnapshots, type SnapshotTask } from './SnapshotRenderer'

interface SceneGraphProps {
  scene: SceneEntry
  variants: VariantValues
  /** Navigate the live scene to a node (clears any outcome override). */
  onNavigateNode: (nodeId: string) => void
}

interface Screen {
  key: string
  frame: string
  state: StateKey
  /** Present when this screen corresponds to a scene node. */
  nodeId?: string
  /** True when this node's gate currently fails under `variants`. */
  gatedOut?: boolean
  level: number
  row: number
}

interface PlacedScreen extends Screen {
  taskKey: string
  x: number
  y: number
  width: number
  height: number
}

interface Edge {
  from: string
  to: string
  label: string
  kind: 'outcome' | 'gate'
}

const PAD_X = 56
const PAD_Y = 56
const HEADER_OFFSET = 24
const COL_GAP = 168
const ROW_GAP = 84
const PLACEHOLDER_W = 320
const PLACEHOLDER_H = 180

function passesGate(node: SceneNode, variants: VariantValues): boolean {
  if (!node.gate) return true
  try {
    return node.gate({ variants })
  } catch {
    return false
  }
}

const screenKey = (frame: string, state: StateKey) => `${frame}\u0000${state}`

/**
 * Walk every node, outcome, and gate fallback in the scene so Scene Overview
 * always displays ALL screens/states of the scene (even when a node's gate
 * fails under the active variant assignment).
 */
function buildGraph(
  scene: SceneEntry,
  variants: VariantValues,
): { screens: Screen[]; edges: Edge[] } {
  const nodes = scene.scene.nodes
  const nodeByScreen = new Map<string, { id: string; node: SceneNode; gated: boolean }>()

  for (const [id, node] of Object.entries(nodes)) {
    const k = screenKey(node.frame, node.state)
    if (!nodeByScreen.has(k)) {
      nodeByScreen.set(k, { id, node, gated: !passesGate(node, variants) })
    }
  }

  const screens = new Map<string, Screen>()
  const edges: Edge[] = []
  const edgeSet = new Set<string>()
  const queue: string[] = []

  function addScreen(frame: string, state: StateKey): string {
    const k = screenKey(frame, state)
    if (!screens.has(k)) {
      const meta = nodeByScreen.get(k)
      screens.set(k, {
        key: k,
        frame,
        state,
        nodeId: meta?.id,
        gatedOut: meta?.gated ?? false,
        level: 0,
        row: 0,
      })
      queue.push(k)
    }
    return k
  }

  function addEdge(from: string, to: string, label: string, kind: Edge['kind']) {
    const id = `${from}|${to}|${label}|${kind}`
    if (edgeSet.has(id)) return
    edgeSet.add(id)
    edges.push({ from, to, label, kind })
  }

  const initialNode = nodes[scene.scene.initial]
  const seedKey = initialNode ? addScreen(initialNode.frame, initialNode.state) : null

  for (const node of Object.values(nodes)) {
    addScreen(node.frame, node.state)
  }

  while (queue.length) {
    const k = queue.shift() as string
    const meta = nodeByScreen.get(k)
    if (!meta) continue

    for (const o of (meta.node.outcomes ?? []).filter((o) => o.frame !== meta.node.frame)) {
      const tk = addScreen(o.frame, o.state)
      addEdge(k, tk, o.id, 'outcome')
    }

    if (meta.node.fallback) {
      const fbNode = nodes[meta.node.fallback]
      if (fbNode) {
        const fk = addScreen(fbNode.frame, fbNode.state)
        addEdge(k, fk, 'fallback', 'gate')
      }
    }
  }

  // Longest-path layering (cycle-safe) so child screens sit to the right of parents.
  const level = new Map<string, number>()
  for (const k of screens.keys()) level.set(k, 0)
  if (seedKey) level.set(seedKey, 0)

  const maxDepth = Math.max(1, screens.size - 1)
  for (let i = 0; i < screens.size; i++) {
    let changed = false
    for (const e of edges) {
      if (e.from === e.to) continue
      const want = Math.min(maxDepth, (level.get(e.from) ?? 0) + 1)
      if (want > (level.get(e.to) ?? 0)) {
        level.set(e.to, want)
        changed = true
      }
    }
    if (!changed) break
  }

  const order = [...screens.values()]
  const rowCounter = new Map<number, number>()
  for (const s of order) {
    s.level = level.get(s.key) ?? 0
    const r = rowCounter.get(s.level) ?? 0
    s.row = r
    rowCounter.set(s.level, r + 1)
  }

  return { screens: order, edges }
}

function visibleVariantsFor(
  entry: RegistryEntry | undefined,
  variants: VariantValues,
): Partial<VariantValues> {
  const keys = (entry?.variants ?? []) as readonly VariantKey[]
  return Object.fromEntries(keys.map((k) => [k, variants[k]])) as Partial<VariantValues>
}

function serializeVisibleVariants(
  entry: RegistryEntry | undefined,
  variants: VariantValues,
): string {
  const keys = (entry?.variants ?? []) as readonly VariantKey[]
  return keys.map((k) => `${k}=${variants[k]}`).join(',')
}

export default function SceneGraph({ scene, variants, onNavigateNode }: SceneGraphProps) {
  const { screens, edges } = useMemo(() => buildGraph(scene, variants), [scene, variants])

  const tasks: SnapshotTask[] = useMemo(() => {
    const out: SnapshotTask[] = []
    for (const screen of screens) {
      const entry = registry.find((e) => e.name === screen.frame)
      const stateObj =
        entry?.states[screen.state] ??
        (entry ? entry.states[Object.keys(entry.states)[0]] : undefined)
      if (!entry || !stateObj) continue
      const vSig = serializeVisibleVariants(entry, variants)
      const visible = visibleVariantsFor(entry, variants)
      out.push({
        key: `scene-screen::${screen.frame}::${screen.state}::${vSig}`,
        frame: entry.name, state: screen.state, variants: visible,
      })
    }
    return out
  }, [screens, variants])

  const { snapshots, stage } = useFrozenSnapshots(tasks)

  const { placed, byKey, contentWidth, contentHeight, initialReady } = useMemo(() => {
    const columns = new Map<number, Screen[]>()
    let maxLevel = 0
    for (const s of screens) {
      maxLevel = Math.max(maxLevel, s.level)
      const col = columns.get(s.level) ?? []
      col.push(s)
      columns.set(s.level, col)
    }

    const sizeOf = (s: Screen) => {
      const entry = registry.find((e) => e.name === s.frame)
      const vSig = serializeVisibleVariants(entry, variants)
      const taskKey = `scene-screen::${s.frame}::${s.state}::${vSig}`
      const snap = snapshots[taskKey]
      return {
        taskKey,
        width: snap?.width ?? PLACEHOLDER_W,
        height: snap?.height ?? PLACEHOLDER_H,
      }
    }

    const colWidths = new Map<number, number>()
    const colHeights = new Map<number, number>()
    let tallestCol = 0

    for (let lvl = 0; lvl <= maxLevel; lvl++) {
      const col = columns.get(lvl) ?? []
      let w = 0
      let h = 0
      col.forEach((s, idx) => {
        const sz = sizeOf(s)
        w = Math.max(w, sz.width)
        h += sz.height + (idx > 0 ? ROW_GAP : 0)
      })
      colWidths.set(lvl, w)
      colHeights.set(lvl, h)
      tallestCol = Math.max(tallestCol, h)
    }

    const colX = new Map<number, number>()
    let runX = PAD_X
    for (let lvl = 0; lvl <= maxLevel; lvl++) {
      const w = colWidths.get(lvl) ?? 0
      colX.set(lvl, runX)
      if (w > 0) runX += w + COL_GAP
    }

    const placedList: PlacedScreen[] = []
    for (let lvl = 0; lvl <= maxLevel; lvl++) {
      const col = columns.get(lvl) ?? []
      const colH = colHeights.get(lvl) ?? 0
      let curY = PAD_Y + HEADER_OFFSET + Math.round((tallestCol - colH) / 2)
      const x = colX.get(lvl) ?? PAD_X

      for (const s of col) {
        const sz = sizeOf(s)
        placedList.push({
          ...s,
          taskKey: sz.taskKey,
          x,
          y: curY,
          width: sz.width,
          height: sz.height,
        })
        curY += sz.height + ROW_GAP
      }
    }

    const map = new Map(placedList.map((p) => [p.key, p]))
    const totalW = Math.max(PAD_X * 2, runX - COL_GAP + PAD_X)
    const totalH = Math.max(PAD_Y * 2, PAD_Y * 2 + HEADER_OFFSET + tallestCol)
    const allMeasured = tasks.every((t) => Boolean(snapshots[t.key]))

    return {
      placed: placedList,
      byKey: map,
      contentWidth: totalW,
      contentHeight: totalH,
      initialReady: allMeasured,
    }
  }, [screens, variants, snapshots, tasks])

  if (screens.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#f5f5f5] text-sm text-gray-400">
        No screens defined in this scene.
      </div>
    )
  }

  return (
    <>
      {stage}
      <FigmaCanvas
        contentWidth={contentWidth}
        contentHeight={contentHeight}
        fitKey={`scene-overview::${scene.name}`}
        readyToFit={initialReady}
      >
        {/* Prototype flow connectors */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          width={contentWidth}
          height={contentHeight}
        >
          <defs>
            <marker
              id="scene-arrow-outcome"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="3"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M0 0 L6 3 L0 6 Z" fill="#0d99ff" />
            </marker>
            <marker
              id="scene-arrow-gate"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="3"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M0 0 L6 3 L0 6 Z" fill="#f59e0b" />
            </marker>
          </defs>
          {edges.map((e, i) => {
            const from = byKey.get(e.from)
            const to = byKey.get(e.to)
            if (!from || !to) return null
            const sx = from.x + from.width
            const sy = from.y + from.height / 2
            const tx = to.x
            const ty = to.y + to.height / 2
            const dx = Math.max(56, Math.abs(tx - sx) * 0.45)
            const isGate = e.kind === 'gate'
            return (
              <g key={i}>
                <circle
                  cx={sx}
                  cy={sy}
                  r={3.5}
                  fill="#ffffff"
                  stroke={isGate ? '#f59e0b' : '#0d99ff'}
                  strokeWidth={1.5}
                />
                <path
                  d={`M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`}
                  fill="none"
                  stroke={isGate ? '#f59e0b' : '#0d99ff'}
                  strokeWidth={1.5}
                  strokeDasharray={isGate ? '5 4' : undefined}
                  markerEnd={`url(#${isGate ? 'scene-arrow-gate' : 'scene-arrow-outcome'})`}
                />
              </g>
            )
          })}
        </svg>

        {/* Minimal connector labels */}
        {edges.map((e, i) => {
          const from = byKey.get(e.from)
          const to = byKey.get(e.to)
          if (!from || !to) return null
          const sx = from.x + from.width
          const sy = from.y + from.height / 2
          const tx = to.x
          const ty = to.y + to.height / 2
          const isGate = e.kind === 'gate'
          return (
            <span
              key={i}
              title={isGate ? 'Gate fallback' : undefined}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border text-[10px] font-medium shadow-xs ${
                isGate
                  ? 'border-amber-200 bg-amber-50/95 p-1 text-amber-700'
                  : 'border-sky-200 bg-white/95 px-2 py-0.5 text-[#0d99ff]'
              }`}
              style={{ left: (sx + tx) / 2, top: (sy + ty) / 2 }}
            >
              {isGate ? (
                <>
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <rect x="2.5" y="5.5" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
                    <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                  </svg>
                  <span className="sr-only">Gate fallback</span>
                </>
              ) : (
                e.label
              )}
            </span>
          )
        })}

        {/* Screen UI artboards */}
        {placed.map((screen) => {
          const snap = snapshots[screen.taskKey]
          const navigable = Boolean(screen.nodeId)

          return (
            <div
              key={screen.key}
              style={{
                position: 'absolute',
                left: screen.x,
                top: screen.y - HEADER_OFFSET,
                width: screen.width,
              }}
            >
              <div
                data-canvas-interactive="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="mb-1.5 flex items-center gap-1.5 whitespace-nowrap"
                style={{ height: HEADER_OFFSET - 6 }}
              >
                {navigable ? (
                  <button
                    type="button"
                    onClick={() => onNavigateNode(screen.nodeId!)}
                    title={`Open node "${screen.nodeId}" in live scene`}
                    className="flex items-center gap-1.5 truncate text-[11px] font-medium text-gray-500 transition-colors hover:text-[#0d99ff]"
                  >
                    <span>{screen.frame}</span>
                    <span aria-hidden="true" className="text-gray-300">/</span>
                    <span className="text-gray-400">{screen.state}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 truncate text-[11px] font-medium text-gray-500">
                    <span>{screen.frame}</span>
                    <span aria-hidden="true" className="text-gray-300">/</span>
                    <span className="text-gray-400">{screen.state}</span>
                  </div>
                )}
                {screen.gatedOut && (
                  <span
                    title="Gate failed under active variants"
                    className="inline-flex items-center rounded bg-amber-100/80 p-0.5 text-amber-700"
                  >
                    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <rect x="2.5" y="5.5" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
                      <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                    </svg>
                    <span className="sr-only">Gated</span>
                  </span>
                )}
              </div>

              <div
                onDoubleClick={
                  navigable ? () => onNavigateNode(screen.nodeId!) : undefined
                }
                title={
                  navigable
                    ? `Double-click to open "${screen.nodeId}" in live scene`
                    : `${screen.frame} / ${screen.state}`
                }
                style={{ width: screen.width, height: screen.height }}
                className={`relative transition-shadow ${
                  screen.gatedOut ? 'opacity-75' : ''
                } ${
                  navigable
                    ? 'hover:ring-1 hover:ring-[#0d99ff]/60 hover:ring-offset-1 hover:ring-offset-[#f5f5f5]'
                    : ''
                }`}
              >
                {snap ? (
                  <div
                    data-atelier-preview data-atelier-frozen="" inert
                    className="pointer-events-none"
                    dangerouslySetInnerHTML={{ __html: snap.html }}
                  />
                ) : (
                  <div
                    style={{ width: screen.width, height: screen.height }}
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
