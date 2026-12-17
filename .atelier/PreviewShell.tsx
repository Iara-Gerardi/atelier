import { useEffect, useMemo, useState } from 'react'
import type { RegistryEntry, SceneEntry, StateKey } from '@/.atelier/registry/types'
import { registry, scenes } from './registry'
import {
  defaultVariants,
  variantAxes,
  type PartialVariants,
  type VariantKey,
  type VariantValues,
} from './variants'
import StateBar from './StateBar'
import ComponentCanvas from './ComponentCanvas'
import CanvasGrid from './CanvasGrid'
import VariantBar from './VariantBar'
import { sceneVariantKeys } from './sceneVariants'
import ScanStatus from './ScanStatus'
import SceneCanvas from './SceneCanvas'
import SceneGraph from './SceneGraph'

type Mode = 'frame' | 'scene' | 'canvas'

interface Selection {
  mode: Mode
  frameIndex: number
  stateKey: StateKey
  sceneIndex: number
  nodeId: string
  /**
   * Scene-mode-only override of the rendered frame, set after the user
   * dispatches an outcome. Undefined means "render the node's frame".
   */
  sceneFrame?: string
  /**
   * Scene-mode-only override of the rendered state, set by either an outcome
   * dispatch (= outcome.state) or a StateBar interaction.
   */
  sceneState?: StateKey
}

function parseVariantsParam(raw: string | null): Partial<VariantValues> {
  if (!raw) return {}
  const out: Partial<VariantValues> = {}
  for (const piece of raw.split(',')) {
    const [key, value] = piece.split(':')
    if (!key || !value) continue
    if (!(key in variantAxes)) continue
    const axis = variantAxes[key as VariantKey]
    if (axis.values.some((v) => v.value === value)) {
      ;(out as Record<string, string>)[key] = value
    }
  }
  return out
}

function serializeVariants(values: VariantValues): string {
  // Only encode non-default values so URLs stay short and round-trip cleanly.
  return (Object.keys(variantAxes) as VariantKey[])
    .filter((k) => values[k] !== defaultVariants[k])
    .map((k) => `${k}:${values[k]}`)
    .join(',')
}

function resolveInitialSelection(): Selection {
  const params = new URLSearchParams(window.location.search)
  const sceneName = params.get('scene')
  if (sceneName) {
    const sceneIndex = scenes.findIndex((s) => s.name === sceneName)
    if (sceneIndex !== -1) {
      const scene = scenes[sceneIndex]
      const nodeParam = params.get('node')
      const nodeId =
        nodeParam && scene.scene.nodes[nodeParam] ? nodeParam : scene.scene.initial
      const frameParam = params.get('frame') ?? undefined
      const sceneFrame =
        frameParam && registry.some((r) => r.name === frameParam) ? frameParam : undefined
      const stateParam = params.get('state') ?? undefined
      const stateFrame =
        sceneFrame ?? scene.scene.nodes[nodeId]?.frame ?? ''
      const stateRegistry = registry.find((r) => r.name === stateFrame)
      const sceneState =
        stateParam && stateRegistry?.states[stateParam] ? stateParam : undefined
      return {
        mode: 'scene',
        sceneIndex,
        nodeId,
        sceneFrame,
        sceneState,
        frameIndex: 0,
        stateKey: registry.length > 0 ? Object.keys(registry[0].states)[0] : '',
      }
    }
  }
  if (params.get('mode') === 'canvas') {
    return {
      mode: 'canvas',
      sceneIndex: 0,
      nodeId: scenes.length > 0 ? scenes[0].scene.initial : '',
      frameIndex: 0,
      stateKey: registry.length > 0 ? Object.keys(registry[0].states)[0] : '',
    }
  }
  const frameName = params.get('frame')
  let frameIndex = 0
  if (frameName) {
    const idx = registry.findIndex((e) => e.name === frameName)
    if (idx !== -1) frameIndex = idx
  }
  const state = params.get('state')
  const stateKeys = registry.length > 0 ? Object.keys(registry[frameIndex].states) : []
  const stateKey = state && stateKeys.includes(state) ? state : stateKeys[0] ?? ''
  return {
    mode: 'frame',
    frameIndex,
    stateKey,
    sceneIndex: 0,
    nodeId: scenes.length > 0 ? scenes[0].scene.initial : '',
  }
}

function resolveInitialVariants(): VariantValues {
  const params = new URLSearchParams(window.location.search)
  return { ...defaultVariants, ...parseVariantsParam(params.get('v')) }
}

function groupByCategory(entries: RegistryEntry[]): Record<string, RegistryEntry[]> {
  return entries.reduce<Record<string, RegistryEntry[]>>((acc, entry) => {
    const group = acc[entry.category] ?? []
    return { ...acc, [entry.category]: [...group, entry] }
  }, {})
}

function groupScenesByCategory(entries: SceneEntry[]): Record<string, SceneEntry[]> {
  return entries.reduce<Record<string, SceneEntry[]>>((acc, entry) => {
    const group = acc[entry.category] ?? []
    return { ...acc, [entry.category]: [...group, entry] }
  }, {})
}

function GridIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="6" height="6" rx="1" fill="currentColor" />
      <rect x="9" y="1" width="6" height="6" rx="1" fill="currentColor" />
      <rect x="1" y="9" width="6" height="6" rx="1" fill="currentColor" />
      <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" />
    </svg>
  )
}

function SingleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function GraphIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="3" cy="8" r="2" fill="currentColor" />
      <circle cx="13" cy="3" r="2" fill="currentColor" />
      <circle cx="13" cy="13" r="2" fill="currentColor" />
      <line x1="4.7" y1="7" x2="11.3" y2="3.9" stroke="currentColor" strokeWidth="1.3" />
      <line x1="4.7" y1="9" x2="11.3" y2="12.1" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

/** Variants the scene depends on: frame opt-ins, gate reads and outcome `set` flips. */
function sceneRelevantVariants(scene: SceneEntry): VariantKey[] {
  return sceneVariantKeys(scene.scene, (name) =>
    registry.find((e) => e.name === name)?.variants as readonly VariantKey[] | undefined,
  )
}

export default function PreviewShell() {
  const [selection, setSelection] = useState<Selection>(() => resolveInitialSelection())
  const [variants, setVariants] = useState<VariantValues>(() => resolveInitialVariants())
  const [sceneGraphOpen, setSceneGraphOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('overview') === '1'
  })
  const [canvasFocus, setCanvasFocus] = useState<{ frameName: string; seq: number } | null>(null)
  useEffect(() => {
    const params = new URLSearchParams()
    if (selection.mode === 'scene') {
      const scene = scenes[selection.sceneIndex]
      if (scene) {
        params.set('scene', scene.name)
        params.set('node', selection.nodeId)
        if (selection.sceneFrame) params.set('frame', selection.sceneFrame)
        if (selection.sceneState) params.set('state', selection.sceneState)
        if (sceneGraphOpen) params.set('overview', '1')
      }
    } else if (selection.mode === 'canvas') {
      params.set('mode', 'canvas')
    } else {
      const frame = registry[selection.frameIndex]
      if (frame) {
        params.set('frame', frame.name)
        params.set('state', selection.stateKey)
      }
    }
    const serialized = serializeVariants(variants)
    if (serialized) params.set('v', serialized)
    const query = params.toString()
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname)
  }, [selection, variants, sceneGraphOpen])

  const frameGroups = groupByCategory(registry)
  const sceneGroups = groupScenesByCategory(scenes)

  function selectFrame(idx: number) {
    const entry = registry[idx]
    if (!entry) return
    const stateKey = Object.keys(entry.states)[0] ?? ''

    if (selection.mode === 'canvas') {
      setSelection((prev) => ({
        ...prev,
        frameIndex: idx,
        stateKey,
      }))
      setCanvasFocus((prev) => ({
        frameName: entry.name,
        seq: (prev?.seq ?? 0) + 1,
      }))
      return
    }

    setSceneGraphOpen(false)
    setSelection((prev) => ({
      ...prev,
      mode: 'frame',
      frameIndex: idx,
      stateKey,
      sceneFrame: undefined,
      sceneState: undefined,
    }))
  }

  function handleCanvasSelectFrame(frameName: string, stateKey: StateKey, cellVariants: PartialVariants = {}) {
    const idx = registry.findIndex((e) => e.name === frameName)
    if (idx === -1) return
    setVariants((prev) => ({ ...prev, ...cellVariants }))
    setSelection((prev) => ({
      ...prev,
      frameIndex: idx,
      stateKey,
    }))
  }

  function handleCanvasOpenFrame(frameName: string, stateKey: StateKey, cellVariants: PartialVariants = {}) {
    const idx = registry.findIndex((e) => e.name === frameName)
    if (idx === -1) return
    setSceneGraphOpen(false)
    // Open the frame with the variant values of the row that was double-clicked.
    setVariants((prev) => ({ ...prev, ...cellVariants }))
    setSelection((prev) => ({
      ...prev,
      mode: 'frame',
      frameIndex: idx,
      stateKey,
      sceneFrame: undefined,
      sceneState: undefined,
    }))
  }

  function selectScene(idx: number) {
    const scene = scenes[idx]
    setSceneGraphOpen(false)
    setSelection((prev) => ({
      ...prev,
      mode: 'scene',
      sceneIndex: idx,
      nodeId: scene.scene.initial,
      sceneFrame: undefined,
      sceneState: undefined,
    }))
  }

  function setActiveState(stateKey: StateKey) {
    setSelection((prev) => ({ ...prev, stateKey }))
  }

  function setMode(mode: Mode) {
    setSelection((prev) => ({ ...prev, mode }))
  }

  function navigateNode(nodeId: string) {
    setSceneGraphOpen(false)
    setSelection((prev) => ({
      ...prev,
      nodeId,
      sceneFrame: undefined,
      sceneState: undefined,
    }))
  }

  function handleDispatch(outcomeId: string) {
    const scene = scenes[selection.sceneIndex]
    if (!scene) return
    const node = scene.scene.nodes[selection.nodeId]
    const outcome = node?.outcomes?.find((o) => o.id === outcomeId)
    if (!outcome) return
    if (outcome.set) {
      setVariants((prev) => ({ ...prev, ...outcome.set }))
    }
    setSelection((prev) => ({
      ...prev,
      nodeId: scene.category === 'Auto' && scene.scene.nodes[outcomeId]?.frame === outcome.frame ? outcomeId : prev.nodeId,
      sceneFrame: outcome.frame,
      sceneState: outcome.state,
    }))
  }

  function handleSceneStateChange(stateKey: StateKey) {
    setSelection((prev) => {
      const scene = scenes[prev.sceneIndex]
      // If no frame override is set yet, lock it to the entry node's frame so
      // the URL captures what the user is looking at unambiguously.
      const sceneFrame =
        prev.sceneFrame ?? scene?.scene.nodes[prev.nodeId]?.frame ?? prev.sceneFrame
      return { ...prev, sceneFrame, sceneState: stateKey }
    })
  }

  function restartScene() {
    const scene = scenes[selection.sceneIndex]
    if (!scene) return
    setSelection((prev) => ({
      ...prev,
      nodeId: scene.scene.initial,
      sceneFrame: undefined,
      sceneState: undefined,
    }))
  }

  const isOverviewSurface =
    selection.mode === 'canvas' || (selection.mode === 'scene' && sceneGraphOpen)

  useEffect(() => {
    if (!isOverviewSurface) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (selection.mode === 'canvas') {
        setSelection((prev) => ({ ...prev, mode: 'frame' }))
      } else if (selection.mode === 'scene' && sceneGraphOpen) {
        setSceneGraphOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOverviewSurface, selection.mode, sceneGraphOpen])
  const activeFrame = registry[selection.frameIndex]
  const activeScene = scenes[selection.sceneIndex]
  const availableStates = activeFrame ? Object.keys(activeFrame.states) : []
  const stateDescriptions = useMemo(() => {
    if (!activeFrame) return undefined
    return Object.fromEntries(
      Object.entries(activeFrame.states).map(([k, s]) => [k, s.description]),
    )
  }, [activeFrame])

  let topBarTitle = ''
  let topBarSrTitle = 'Frames canvas'
  if (selection.mode === 'frame' && activeFrame) {
    topBarTitle = activeFrame.name
    topBarSrTitle = ''
  } else if (selection.mode === 'scene' && activeScene) {
    topBarTitle = activeScene.name
    topBarSrTitle = sceneGraphOpen ? ' scene overview' : ''
  }

  let relevantVariantKeys: VariantKey[] = []
  if (selection.mode === 'frame' && activeFrame) {
    relevantVariantKeys = (activeFrame.variants ?? []) as readonly unknown[] as VariantKey[]
  } else if (selection.mode === 'scene' && activeScene) {
    relevantVariantKeys = sceneRelevantVariants(activeScene)
  }

  return (
    <>
    <ScanStatus />
    <div className="atelier-ui flex h-screen overflow-hidden font-sans text-sm">
      {/* Sidebar */}
      <aside aria-label="Workbench navigation" className="flex w-60 shrink-0 flex-col overflow-y-auto bg-gray-900 pt-4 pb-14">
        <div className="mb-4 px-4">
          <span className="text-xs font-semibold uppercase tracking-widest text-gray-500">
            Atelier
          </span>
        </div>

        {scenes.length > 0 && (
          <div className="mb-4">
            <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-wider text-indigo-400">
              Scenes
            </p>
            {Object.entries(sceneGroups).map(([category, entries]) => (
              <div key={category} className="mb-2">
                {Object.keys(sceneGroups).length > 1 && (
                  <p className="mb-0.5 px-4 text-[10px] uppercase tracking-wider text-gray-600">
                    {category}
                  </p>
                )}
                {entries.map((entry) => {
                  const idx = scenes.indexOf(entry)
                  const isActive = selection.mode === 'scene' && idx === selection.sceneIndex
                  return (
                    <button
                      key={entry.name}
                      onClick={() => selectScene(idx)}
                      aria-current={isActive ? 'true' : undefined}
                      className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                        isActive
                          ? 'bg-gray-800 font-medium text-white'
                          : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
                      }`}
                    >
                      {entry.name}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        )}

        {Object.entries(frameGroups).map(([category, entries]) => (
          <div key={category} className="mb-4">
            <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              {category}
            </p>
            {entries.map((entry) => {
              const idx = registry.indexOf(entry)
              const isActive =
                idx === selection.frameIndex &&
                (selection.mode === 'frame' || selection.mode === 'canvas')
              return (
                <button
                  key={entry.name}
                  onClick={() => selectFrame(idx)}
                  aria-current={isActive ? 'true' : undefined}
                  className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                    isActive
                      ? 'bg-gray-800 font-medium text-white'
                      : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
                  }`}
                >
                  {entry.name}
                </button>
              )
            })}
          </div>
        ))}
      </aside>

      {/* Main area */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-gray-200 bg-white px-6 py-3">
          <span className="font-medium text-gray-800">
            {topBarTitle}
            {topBarSrTitle && <span className="sr-only">{topBarSrTitle}</span>}
          </span>
          <div className="flex items-center gap-2">
            {selection.mode === 'scene' ? (
              <button
                type="button"
                onClick={() => setSceneGraphOpen((open) => !open)}
                aria-pressed={sceneGraphOpen}
                aria-label={sceneGraphOpen ? 'Exit scene overview' : 'Scene overview'}
                title={sceneGraphOpen ? 'Exit scene overview (Esc)' : 'Scene overview'}
                className={`rounded-md p-1.5 transition-colors ${
                  sceneGraphOpen
                    ? 'bg-gray-900 text-white hover:bg-gray-800'
                    : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                {sceneGraphOpen ? <SingleIcon /> : <GraphIcon />}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setMode(selection.mode === 'canvas' ? 'frame' : 'canvas')}
                aria-pressed={selection.mode === 'canvas'}
                aria-label={selection.mode === 'canvas' ? 'Exit frames canvas' : 'Frames canvas'}
                title={selection.mode === 'canvas' ? 'Exit frames canvas (Esc)' : 'Frames canvas'}
                className={`rounded-md p-1.5 transition-colors ${
                  selection.mode === 'canvas'
                    ? 'bg-gray-900 text-white hover:bg-gray-800'
                    : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                {selection.mode === 'canvas' ? <SingleIcon /> : <GridIcon />}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-hidden">

        {/* Variant bar — only when at least one axis applies to the active live frame/scene */}
        {!isOverviewSurface && relevantVariantKeys.length > 0 && (
          <VariantBar
            keys={relevantVariantKeys}
            values={variants}
            onChange={setVariants}
          />
        )}

        {selection.mode === 'frame' && activeFrame && (
          <>
            <StateBar
              states={availableStates}
              activeState={selection.stateKey}
              descriptions={stateDescriptions}
              onChange={setActiveState}
            />
            <ComponentCanvas
              entry={activeFrame}
              activeState={selection.stateKey}
              variants={variants}
            />
          </>
        )}

        {selection.mode === 'scene' && activeScene && sceneGraphOpen && (
          <SceneGraph
            scene={activeScene}
            variants={variants}
            onNavigateNode={navigateNode}
          />
        )}

        {selection.mode === 'scene' && activeScene && !sceneGraphOpen && (
          <SceneCanvas
            scene={activeScene}
            currentNodeId={selection.nodeId}
            displayedFrame={selection.sceneFrame}
            displayedState={selection.sceneState}
            variants={variants}
            onDispatch={handleDispatch}
            onStateChange={handleSceneStateChange}
            onRestart={restartScene}
            onNavigateNode={navigateNode}
          />
        )}

        {selection.mode === 'canvas' && (
          <CanvasGrid
            entries={registry}
            variants={variants}
            selectedFrameName={activeFrame?.name}
            selectedStateKey={selection.stateKey}
            focusRequest={canvasFocus}
            onSelectFrame={handleCanvasSelectFrame}
            onOpenFrame={handleCanvasOpenFrame}
          />
        )}
        </div>
        </div>
      </div>
    </div>
    </>
  )
}
