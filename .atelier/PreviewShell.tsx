import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RegistryEntry, SceneEntry, StateKey } from '@/.atelier/registry/types'
import { registry, scenes } from './registry'
import type { LabExperiment, LabSession, LabValues } from '../ai/tools/lab/schema'
import {
  defaultVariants,
  variantAxes,
  type VariantKey,
  type VariantValues,
} from './variants'
import StateBar from './StateBar'
import ComponentCanvas from './ComponentCanvas'
import CanvasGrid from './CanvasGrid'
import VariantBar from './VariantBar'
import SceneCanvas from './SceneCanvas'
import SceneGraph from './SceneGraph'
import LabPanel from './LabPanel'
import { LabContext } from './LabContext'
import { LAB_ENABLED } from './flags'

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
  const story = params.get('story')
  let frameIndex = 0
  if (story) {
    const idx = registry.findIndex((e) => e.name === story)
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

function decodeLabPiece(value: string): string {
  if (!value.includes('%')) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseLabValues(raw: string | null): LabValues {
  if (!raw) return {}
  const out: LabValues = {}
  for (const piece of raw.split(',')) {
    const index = piece.indexOf('~')
    if (index === -1) continue
    const id = decodeLabPiece(piece.slice(0, index))
    const value = decodeLabPiece(piece.slice(index + 1))
    if (!id) continue
    if (value === 'true') out[id] = true
    else if (value === 'false') out[id] = false
    else out[id] = /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value
  }
  return out
}

function serializeLabValues(values: LabValues): string {
  return Object.entries(values)
    .map(([id, value]) => `${encodeURIComponent(id)}~${encodeURIComponent(String(value))}`)
    .join(',')
}

function labSessionKey(session: LabSession | null): string {
  if (!session) return ''
  return [
    session.frame,
    session.state,
    session.sourceFingerprint,
    session.interpreter,
    session.controls.map((control) => `${control.id}:${control.instances}`).join('|'),
  ].join('::')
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

/**
 * Variants the scene cares about = union of `meta.variants` across every
 * frame referenced by any node (entry or outcome target). Frames that don't
 * opt in contribute nothing.
 */
function sceneRelevantVariants(scene: SceneEntry): VariantKey[] {
  const out = new Set<VariantKey>()
  for (const node of Object.values(scene.scene.nodes)) {
    const frames = new Set<string>([node.frame])
    for (const outcome of node.outcomes ?? []) {
      frames.add(outcome.frame)
    }
    for (const frameName of frames) {
      const entry = registry.find((e) => e.name === frameName)
      for (const key of entry?.variants ?? []) {
        out.add(key as VariantKey)
      }
    }
  }
  return [...out]
}

export default function PreviewShell() {
  const [selection, setSelection] = useState<Selection>(() => resolveInitialSelection())
  const [variants, setVariants] = useState<VariantValues>(() => resolveInitialVariants())
  const [sceneGraphOpen, setSceneGraphOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('overview') === '1'
  })
  const [canvasFocus, setCanvasFocus] = useState<{ frameName: string; seq: number } | null>(null)
  const [labOpen, setLabOpen] = useState(() => {
    if (!LAB_ENABLED) return false
    const params = new URLSearchParams(window.location.search)
    return params.get('lab') === '1' || params.get('personalize') === '1'
  })
  const [labValues, setLabValues] = useState<LabValues>(() => {
    if (!LAB_ENABLED) return {}
    const params = new URLSearchParams(window.location.search)
    return parseLabValues(params.get('l') ?? params.get('p'))
  })
  const [labSession, setLabSession] = useState<LabSession | null>(null)
  const [labExperiments, setLabExperiments] = useState<LabExperiment[]>([])
  const [compareOriginal, setCompareOriginal] = useState(false)
  const [hoveredControlId, setHoveredControlId] = useState<string | null>(null)
  const [selectedControlId, setSelectedControlId] = useState<string | null>(null)
  const [labRefreshToken, setLabRefreshToken] = useState(0)
  const setSession = useCallback((next: LabSession | null) => {
    setLabSession((prev) => (labSessionKey(prev) === labSessionKey(next) ? prev : next))
  }, [])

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
        params.set('story', frame.name)
        params.set('state', selection.stateKey)
      }
    }
    const serialized = serializeVariants(variants)
    if (serialized) params.set('v', serialized)
    if (LAB_ENABLED) {
      if (labOpen && selection.mode !== 'canvas' && !(selection.mode === 'scene' && sceneGraphOpen)) {
        params.set('lab', '1')
      }
      const labSerialized = serializeLabValues(labValues)
      if (labSerialized) params.set('l', labSerialized)
    }
    const query = params.toString()
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname)
  }, [selection, variants, labOpen, labValues, sceneGraphOpen])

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

  function handleCanvasSelectFrame(frameName: string, stateKey: StateKey) {
    const idx = registry.findIndex((e) => e.name === frameName)
    if (idx === -1) return
    setSelection((prev) => ({
      ...prev,
      frameIndex: idx,
      stateKey,
    }))
  }

  function handleCanvasOpenFrame(frameName: string, stateKey: StateKey) {
    const idx = registry.findIndex((e) => e.name === frameName)
    if (idx === -1) return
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

  useEffect(() => {
    if (!labSession) return
    const ids = new Set(labSession.controls.map((control) => control.id))
    setLabValues((prev) => {
      const next: LabValues = {}
      let changed = false
      for (const [id, value] of Object.entries(prev)) {
        if (ids.has(id)) next[id] = value
        else changed = true
      }
      return changed ? next : prev
    })
  }, [labSession])

  const isOverviewSurface =
    selection.mode === 'canvas' || (selection.mode === 'scene' && sceneGraphOpen)
  const labEnabled = LAB_ENABLED && labOpen && !isOverviewSurface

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
  const labValue = useMemo(
    () => ({
      enabled: labEnabled,
      values: labValues,
      compareOriginal,
      hotControlId: hoveredControlId ?? selectedControlId,
      session: labSession,
      experiments: labExperiments,
      setHoveredControlId,
      setSelectedControlId,
      setSession,
      setExperiments: setLabExperiments,
      refreshToken: labRefreshToken,
    }),
    [
      labEnabled,
      labValues,
      compareOriginal,
      hoveredControlId,
      selectedControlId,
      labSession,
      labExperiments,
      setSession,
      labRefreshToken,
    ],
  )

  const pendingLabChanges = useMemo(() => {
    if (!labSession) return 0
    return labSession.controls.filter((control) => {
      const val = labValues[control.id]
      return val !== undefined && val !== control.default
    }).length
  }, [labSession, labValues])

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
    <LabContext.Provider value={labValue}>
    <div className="flex h-screen overflow-hidden font-sans text-sm">
      {/* Sidebar */}
      <aside aria-label="Workbench navigation" className="flex w-60 shrink-0 flex-col overflow-y-auto bg-gray-900 py-4">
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
            {LAB_ENABLED && !isOverviewSurface && (
              <button
                type="button"
                onClick={() => setLabOpen((open) => !open)}
                aria-pressed={labOpen}
                aria-label="Lab mode"
                title="Lab mode"
                className={`inline-flex items-center gap-1.5 rounded-md p-1.5 text-xs font-medium transition-colors ${
                  labOpen
                    ? 'bg-indigo-600 text-white'
                    : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M6 2h4M6.5 2v3.6L3.4 11.4A1.5 1.5 0 0 0 4.7 13.5h6.6a1.5 1.5 0 0 0 1.3-2.1L9.5 5.6V2"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {(pendingLabChanges > 0 || labExperiments.length > 0) && (
                  <span
                    className={`rounded-full px-1.5 py-0 text-[10px] ${
                      labOpen ? 'bg-indigo-500 text-white' : 'bg-indigo-100 text-indigo-700'
                    }`}
                  >
                    {pendingLabChanges > 0 ? pendingLabChanges : labExperiments.length}
                  </span>
                )}
              </button>
            )}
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
            focusRequest={canvasFocus}
            onSelectFrame={handleCanvasSelectFrame}
            onOpenFrame={handleCanvasOpenFrame}
          />
        )}
        </div>
        {labEnabled && (
          <LabPanel
            session={labSession}
            loading={!labSession}
            values={labValues}
            experiments={labExperiments}
            compareOriginal={compareOriginal}
            selectedControlId={selectedControlId}
            onChange={(id, value) => setLabValues((prev) => ({ ...prev, [id]: value }))}
            onApplyValues={(nextValues) => setLabValues(nextValues)}
            onToggleCompare={() => setCompareOriginal((flag) => !flag)}
            onHover={setHoveredControlId}
            onSelect={setSelectedControlId}
            onRefresh={() => setLabRefreshToken((n) => n + 1)}
            onDismantled={() => {
              setLabValues({})
              setCompareOriginal(false)
              setLabRefreshToken((n) => n + 1)
            }}
          />
        )}
        </div>
      </div>
    </div>
    </LabContext.Provider>
  )
}
