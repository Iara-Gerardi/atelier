import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FrameViewport, SceneEntry, StateKey } from './registry/types'
import { loadScenes, onScenesChanged, type SceneLoad } from './registry/scenes'
import type { FrameInfo, Manifest } from './runtime/protocol'
import { parseViewport, serializeViewport } from './runtime/protocol'
import { defaultVariants, variantAxes, type PartialVariants, type VariantKey, type VariantValues } from './variants'
import StateBar from './StateBar'
import ComponentCanvas from './ComponentCanvas'
import CanvasGrid from './CanvasGrid'
import VariantBar from './VariantBar'
import { sceneVariantKeys } from './sceneVariants'
import ScanStatus from './ScanStatus'
import SceneCanvas, { type DispatchSource, type SceneLogEntry } from './SceneCanvas'
import { applyOutcome } from './sceneRouting'
import SceneGraph from './SceneGraph'
import { useManifest } from './host/useManifest'

type Mode = 'frame' | 'scene' | 'canvas'

interface Selection {
  mode: Mode
  /** Selected frame (frame and canvas modes). */
  frame: string
  stateKey: StateKey
  scene: string
  nodeId: string
  /** Scene-mode override of the rendered frame, set after an outcome dispatch. */
  sceneFrame?: string
  /** Scene-mode override of the rendered state (outcome dispatch or StateBar). */
  sceneState?: StateKey
  /** Explicit viewport; `undefined` uses the frame's `meta.viewport`. */
  viewport?: FrameViewport
  overview: boolean
}

function parseVariantsParam(raw: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const piece of raw?.split(',') ?? []) {
    const [key, value] = piece.split(':')
    if (key && value && variantAxes[key]?.values.some((v) => v.value === value)) out[key] = value
  }
  return out
}

function serializeVariants(values: VariantValues): string {
  // Only non-default values, so URLs stay short and round-trip cleanly.
  return Object.keys(variantAxes)
    .filter((k) => values[k] !== defaultVariants[k])
    .map((k) => `${k}:${values[k]}`)
    .join(',')
}

function firstState(frame: FrameInfo | undefined): StateKey {
  return frame ? Object.keys(frame.states)[0] ?? '' : ''
}

/** Selection encoded in the URL; also used on Back/Forward (popstate). */
export function selectionFromUrl(search: string, frames: readonly FrameInfo[], scenes: readonly SceneEntry[]): Selection {
  const params = new URLSearchParams(search)
  const viewport = parseViewport(params.get('vp'))
  const frameParam = params.get('frame')
  const stateParam = params.get('state')
  const sceneName = params.get('scene')
  const scene = sceneName ? scenes.find((s) => s.name === sceneName) : undefined
  const base = { scene: scenes[0]?.name ?? '', nodeId: scenes[0]?.scene.initial ?? '', viewport, overview: false }
  if (scene) {
    const nodeParam = params.get('node')
    const nodeId = nodeParam && scene.scene.nodes[nodeParam] ? nodeParam : scene.scene.initial
    const sceneFrame = frameParam && frames.some((f) => f.name === frameParam) ? frameParam : undefined
    const stateFrame = frames.find((f) => f.name === (sceneFrame ?? scene.scene.nodes[nodeId]?.frame))
    const sceneState = stateParam && stateFrame?.states[stateParam] ? stateParam : undefined
    return {
      ...base, mode: 'scene', scene: scene.name, nodeId, sceneFrame, sceneState,
      frame: frames[0]?.name ?? '', stateKey: firstState(frames[0]), overview: params.get('overview') === '1',
    }
  }
  const frame = frames.find((f) => f.name === frameParam) ?? frames[0]
  const stateKey = stateParam && frame?.states[stateParam] ? stateParam : firstState(frame)
  return { ...base, mode: params.get('mode') === 'canvas' ? 'canvas' : 'frame', frame: frame?.name ?? '', stateKey }
}

export function selectionToUrl(selection: Selection, variants: VariantValues): string {
  const params = new URLSearchParams()
  if (selection.mode === 'scene') {
    params.set('scene', selection.scene)
    params.set('node', selection.nodeId)
    if (selection.sceneFrame) params.set('frame', selection.sceneFrame)
    if (selection.sceneState) params.set('state', selection.sceneState)
    if (selection.overview) params.set('overview', '1')
  } else {
    if (selection.mode === 'canvas') params.set('mode', 'canvas')
    if (selection.frame) {
      params.set('frame', selection.frame)
      params.set('state', selection.stateKey)
    }
  }
  if (selection.viewport) params.set('vp', serializeViewport(selection.viewport))
  const serialized = serializeVariants(variants)
  if (serialized) params.set('v', serialized)
  const query = params.toString()
  return query ? `?${query}` : location.pathname
}

/** Navigation-level part of a selection: changes to it get their own history entry. */
function historyKey(selection: Selection): string {
  return JSON.stringify([selection.mode, selection.frame, selection.stateKey, selection.scene, selection.nodeId,
    selection.sceneFrame, selection.sceneState, selection.overview])
}

function groupByCategory<T extends { category: string }>(entries: readonly T[]): Record<string, T[]> {
  return entries.reduce<Record<string, T[]>>((acc, entry) => {
    ;(acc[entry.category] ??= []).push(entry)
    return acc
  }, {})
}

function isEditable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return Boolean(element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)))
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

/** Variants the scene depends on: frame axes, gate reads and outcome `set` flips. */
function sceneRelevantVariants(scene: SceneEntry, frames: readonly FrameInfo[]): VariantKey[] {
  return sceneVariantKeys(scene.scene, (name) => frames.find((e) => e.name === name)?.axes)
}

function useScenes(): SceneLoad | null {
  const [load, setLoad] = useState<SceneLoad | null>(null)
  useEffect(() => {
    let alive = true
    void loadScenes().then((value) => { if (alive) setLoad(value) })
    const off = onScenesChanged((reload) => { void reload().then((value) => { if (alive) setLoad(value) }) })
    return () => { alive = false; off() }
  }, [])
  return load
}

function LoadingShell({ error }: { error: string | null }) {
  return (
    <div className="atelier-ui flex h-screen items-center justify-center bg-gray-50 font-sans text-sm text-gray-500">
      <p role={error ? 'alert' : 'status'}>{error ?? 'Loading frames…'}</p>
    </div>
  )
}

/**
 * Workbench shell. Waits for the frame manifest (sent by a hidden document
 * that loads the project's frame modules) and the scene modules, then renders
 * the navigation, bars and the active surface. Live frames render in their own
 * documents (see `host/FrameHost.tsx`).
 */
export default function PreviewShell() {
  const { manifest, error, element } = useManifest()
  const scenes = useScenes()
  return (
    <>
      {element}
      {manifest && scenes ? <Workbench manifest={manifest} sceneLoad={scenes} /> : <LoadingShell error={error} />}
    </>
  )
}

function ProblemList({ manifest, sceneLoad }: { manifest: Manifest; sceneLoad: SceneLoad }) {
  const unknownAxes = manifest.providerAxes.filter((axis) => !(axis in variantAxes))
  const items = [
    ...manifest.failures.map((f) => `${f.file}: ${f.error.message}`),
    ...sceneLoad.failures.map((f) => `${f.file}: ${f.message}`),
    ...manifest.warnings,
    ...unknownAxes.map((axis) => `providers.tsx exports variant "${axis}", which is not declared in variants.ts.`),
  ]
  if (!items.length) return null
  return (
    <details className="mx-3 mb-4 rounded-md bg-red-950/60 px-3 py-2 text-[11px] text-red-200">
      <summary className="cursor-pointer font-medium">{items.length} file{items.length === 1 ? '' : 's'} could not load</summary>
      <ul className="mt-2 space-y-1">
        {items.map((item) => <li key={item} className="break-words">{item}</li>)}
      </ul>
    </details>
  )
}

/** C14: nothing to show yet. */
function EmptyWorkbench({ manifest, sceneLoad }: { manifest: Manifest; sceneLoad: SceneLoad }) {
  return (
    <main className="atelier-ui flex h-screen items-center justify-center bg-gray-50 p-8 font-sans text-sm text-gray-600">
      <div data-atelier-empty-workbench="" className="max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-base font-semibold text-gray-900">No frames yet</h1>
        <p className="mt-2">
          Run <code className="rounded bg-gray-100 px-1 py-0.5">npx atelier init</code> to discover your app and generate
          frames, or add a <code className="rounded bg-gray-100 px-1 py-0.5">*.frame.tsx</code> file under{' '}
          <code className="rounded bg-gray-100 px-1 py-0.5">atelier/frames/</code>. New files appear here automatically.
        </p>
        <div className="mt-4 bg-gray-900"><ProblemList manifest={manifest} sceneLoad={sceneLoad} /></div>
      </div>
    </main>
  )
}

function Workbench({ manifest, sceneLoad }: { manifest: Manifest; sceneLoad: SceneLoad }) {
  if (!manifest.frames.length && !sceneLoad.scenes.length) return <EmptyWorkbench manifest={manifest} sceneLoad={sceneLoad} />
  return <WorkbenchView manifest={manifest} sceneLoad={sceneLoad} />
}

function WorkbenchView({ manifest, sceneLoad }: { manifest: Manifest; sceneLoad: SceneLoad }) {
  const frames = manifest.frames
  const scenes = sceneLoad.scenes
  const [selection, setSelection] = useState<Selection>(() => selectionFromUrl(location.search, frames, scenes))
  const [variants, setVariants] = useState<VariantValues>(() => ({
    ...defaultVariants, ...parseVariantsParam(new URLSearchParams(location.search).get('v')),
  }))
  const [canvasFocus, setCanvasFocus] = useState<{ frameName: string; seq: number } | null>(null)
  const [sceneLog, setSceneLog] = useState<SceneLogEntry[]>([])
  const appendSceneLog = useCallback((entry: Omit<SceneLogEntry, 'at'>) => {
    setSceneLog((previous) => [...previous.slice(-199), { ...entry, at: Date.now() }])
  }, [])

  // A18: navigation-level changes push a history entry, tweaks (variants,
  // viewport) replace it; Back/Forward restore the selection from the URL.
  const [lastKey, setLastKey] = useState(() => historyKey(selection))
  useEffect(() => {
    const url = selectionToUrl(selection, variants)
    const key = historyKey(selection)
    if (key !== lastKey) {
      history.pushState(null, '', url)
      setLastKey(key)
    } else if (url !== location.search && !(url === location.pathname && !location.search)) {
      history.replaceState(null, '', url)
    }
  }, [selection, variants, lastKey])
  useEffect(() => {
    function onPopState() {
      const next = selectionFromUrl(location.search, frames, scenes)
      setLastKey(historyKey(next))
      setSelection(next)
      setVariants({ ...defaultVariants, ...parseVariantsParam(new URLSearchParams(location.search).get('v')) } as VariantValues)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [frames, scenes])

  const frameGroups = groupByCategory(frames)
  const sceneGroups = groupByCategory(scenes)
  const activeFrame = frames.find((f) => f.name === selection.frame)
  const activeScene = scenes.find((s) => s.name === selection.scene)

  function selectFrame(entry: FrameInfo) {
    const stateKey = firstState(entry)
    if (selection.mode === 'canvas') {
      setSelection((prev) => ({ ...prev, frame: entry.name, stateKey }))
      setCanvasFocus((prev) => ({ frameName: entry.name, seq: (prev?.seq ?? 0) + 1 }))
      return
    }
    setSelection((prev) => ({
      ...prev, mode: 'frame', frame: entry.name, stateKey, viewport: undefined,
      sceneFrame: undefined, sceneState: undefined, overview: false,
    }))
  }

  function handleCanvasSelectFrame(frameName: string, stateKey: StateKey, cellVariants: PartialVariants = {}) {
    setVariants((prev) => ({ ...prev, ...cellVariants }) as VariantValues)
    setSelection((prev) => ({ ...prev, frame: frameName, stateKey }))
  }

  function handleCanvasOpenFrame(frameName: string, stateKey: StateKey, cellVariants: PartialVariants = {}) {
    setVariants((prev) => ({ ...prev, ...cellVariants }) as VariantValues)
    setSelection((prev) => ({
      ...prev, mode: 'frame', frame: frameName, stateKey, viewport: undefined,
      sceneFrame: undefined, sceneState: undefined, overview: false,
    }))
  }

  function selectScene(scene: SceneEntry) {
    setSceneLog([])
    setSelection((prev) => ({
      ...prev, mode: 'scene', scene: scene.name, nodeId: scene.scene.initial,
      sceneFrame: undefined, sceneState: undefined, overview: false,
    }))
  }

  const setOverview = useCallback((overview: boolean) => setSelection((prev) => ({ ...prev, overview })), [])

  function navigateNode(nodeId: string) {
    setSelection((prev) => ({ ...prev, nodeId, sceneFrame: undefined, sceneState: undefined, overview: false }))
  }

  /**
   * Dispatch an outcome of the current node (A10): move to its target node
   * (`to`, or the node inferred from its frame and state), apply its variant
   * flips, and log the transition, including no-ops.
   */
  function handleDispatch(outcomeId: string, source: DispatchSource): string {
    if (!activeScene) return 'ignored: no active scene'
    const node = activeScene.scene.nodes[selection.nodeId]
    const outcome = node?.outcomes?.find((o) => o.id === outcomeId)
    if (!outcome) {
      const result = `ignored: node ${selection.nodeId} has no outcome "${outcomeId}"`
      appendSceneLog({ ...source, result, severity: 'warning' })
      return result
    }
    const transition = applyOutcome(
      activeScene.scene,
      { nodeId: selection.nodeId, frame: selection.sceneFrame, state: selection.sceneState },
      outcome,
    )
    appendSceneLog({ ...source, result: transition.result, severity: transition.noop ? 'warning' : 'info' })
    if (outcome.set) setVariants((prev) => ({ ...prev, ...outcome.set }) as VariantValues)
    if (!transition.noop) {
      setSelection((prev) => ({
        ...prev,
        nodeId: transition.position.nodeId,
        sceneFrame: transition.position.frame,
        sceneState: transition.position.state,
      }))
    }
    return transition.result
  }

  function handleSceneStateChange(stateKey: StateKey) {
    setSelection((prev) => {
      const scene = scenes.find((s) => s.name === prev.scene)
      const sceneFrame = prev.sceneFrame ?? scene?.scene.nodes[prev.nodeId]?.frame
      return { ...prev, sceneFrame, sceneState: stateKey }
    })
  }

  function restartScene() {
    if (!activeScene) return
    appendSceneLog({ via: 'restart', result: `back to node ${activeScene.scene.initial}`, severity: 'info' })
    setSelection((prev) => ({ ...prev, nodeId: activeScene.scene.initial, sceneFrame: undefined, sceneState: undefined }))
  }

  const setViewport = (viewport: FrameViewport) => setSelection((prev) => ({ ...prev, viewport }))

  const isOverviewSurface = selection.mode === 'canvas' || (selection.mode === 'scene' && selection.overview)

  // A15: Escape leaves an overview surface, unless something else used it
  // (a popover, an input, an IME composition). Frame key events never reach
  // this document.
  useEffect(() => {
    if (!isOverviewSurface) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || isEditable(e.target)) return
      if (selection.mode === 'canvas') setSelection((prev) => ({ ...prev, mode: 'frame' }))
      else setOverview(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOverviewSurface, selection.mode, setOverview])

  const stateDescriptions = useMemo(
    () => activeFrame && Object.fromEntries(Object.entries(activeFrame.states).map(([k, s]) => [k, s.description])),
    [activeFrame],
  )

  let topBarTitle = ''
  let topBarSrTitle = 'Frames canvas'
  if (selection.mode === 'frame' && activeFrame) {
    topBarTitle = activeFrame.name
    topBarSrTitle = ''
  } else if (selection.mode === 'scene' && activeScene) {
    topBarTitle = activeScene.name
    topBarSrTitle = selection.overview ? ' scene overview' : ''
  }

  let relevantVariantKeys: VariantKey[] = []
  if (selection.mode === 'frame' && activeFrame) relevantVariantKeys = activeFrame.axes.filter((axis) => axis in variantAxes)
  else if (selection.mode === 'scene' && activeScene) relevantVariantKeys = sceneRelevantVariants(activeScene, frames)
  const viewport = selection.viewport ?? activeFrame?.viewport ?? 'auto'
  const sceneViewport = selection.viewport ?? 'auto'

  return (
    <>
    <ScanStatus />
    <div className="atelier-ui flex h-screen overflow-hidden font-sans text-sm">
      <aside aria-label="Workbench navigation" className="flex w-60 shrink-0 flex-col overflow-y-auto bg-gray-900 pt-4 pb-14">
        <div className="mb-4 px-4">
          <span className="text-xs font-semibold uppercase tracking-widest text-gray-500">Atelier</span>
        </div>
        <ProblemList manifest={manifest} sceneLoad={sceneLoad} />

        {scenes.length > 0 && (
          <div className="mb-4">
            <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-wider text-indigo-400">Scenes</p>
            {Object.entries(sceneGroups).map(([category, entries]) => (
              <div key={category} className="mb-2">
                {Object.keys(sceneGroups).length > 1 && (
                  <p className="mb-0.5 px-4 text-[10px] uppercase tracking-wider text-gray-600">{category}</p>
                )}
                {entries.map((entry) => {
                  const isActive = selection.mode === 'scene' && entry.name === selection.scene
                  return (
                    <button
                      key={entry.name}
                      onClick={() => selectScene(entry)}
                      aria-current={isActive ? 'true' : undefined}
                      className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                        isActive ? 'bg-gray-800 font-medium text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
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
            <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-wider text-gray-500">{category}</p>
            {entries.map((entry) => {
              const isActive = entry.name === selection.frame && (selection.mode === 'frame' || selection.mode === 'canvas')
              return (
                <button
                  key={entry.name}
                  onClick={() => selectFrame(entry)}
                  aria-current={isActive ? 'true' : undefined}
                  className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                    isActive ? 'bg-gray-800 font-medium text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
                  }`}
                >
                  {entry.name}
                </button>
              )
            })}
          </div>
        ))}
      </aside>

      <main className="flex flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-gray-200 bg-white px-6 py-3">
          <span className="font-medium text-gray-800">
            {topBarTitle}
            {topBarSrTitle && <span className="sr-only">{topBarSrTitle}</span>}
          </span>
          <div className="flex items-center gap-2">
            {selection.mode === 'scene' ? (
              <button
                type="button"
                onClick={() => setOverview(!selection.overview)}
                aria-pressed={selection.overview}
                aria-label={selection.overview ? 'Exit scene overview' : 'Scene overview'}
                title={selection.overview ? 'Exit scene overview (Esc)' : 'Scene overview'}
                className={`rounded-md p-1.5 transition-colors ${
                  selection.overview ? 'bg-gray-900 text-white hover:bg-gray-800' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                {selection.overview ? <SingleIcon /> : <GraphIcon />}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSelection((prev) => ({ ...prev, mode: prev.mode === 'canvas' ? 'frame' : 'canvas' }))}
                aria-pressed={selection.mode === 'canvas'}
                aria-label={selection.mode === 'canvas' ? 'Exit frames canvas' : 'Frames canvas'}
                title={selection.mode === 'canvas' ? 'Exit frames canvas (Esc)' : 'Frames canvas'}
                className={`rounded-md p-1.5 transition-colors ${
                  selection.mode === 'canvas' ? 'bg-gray-900 text-white hover:bg-gray-800' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                {selection.mode === 'canvas' ? <SingleIcon /> : <GridIcon />}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden">
          {!isOverviewSurface && relevantVariantKeys.length > 0 && (
            <VariantBar keys={relevantVariantKeys} values={variants} onChange={setVariants} />
          )}

          {selection.mode === 'frame' && activeFrame && (
            <>
              <StateBar
                states={Object.keys(activeFrame.states)}
                activeState={selection.stateKey}
                descriptions={stateDescriptions}
                onChange={(stateKey) => setSelection((prev) => ({ ...prev, stateKey }))}
              />
              <ComponentCanvas
                entry={activeFrame}
                activeState={selection.stateKey}
                variants={variants}
                viewport={viewport}
                onViewportChange={setViewport}
              />
            </>
          )}

          {selection.mode === 'frame' && !activeFrame && (
            <p className="m-auto text-gray-400">No frames registered.</p>
          )}

          {selection.mode === 'scene' && activeScene && selection.overview && (
            <SceneGraph scene={activeScene} frames={frames} variants={variants} onNavigateNode={navigateNode} />
          )}

          {selection.mode === 'scene' && activeScene && !selection.overview && (
            <SceneCanvas
              scene={activeScene}
              frames={frames}
              currentNodeId={selection.nodeId}
              displayedFrame={selection.sceneFrame}
              displayedState={selection.sceneState}
              variants={variants}
              viewport={sceneViewport}
              onViewportChange={setViewport}
              onDispatch={handleDispatch}
              onSceneLog={appendSceneLog}
              sceneLog={sceneLog}
              onStateChange={handleSceneStateChange}
              onRestart={restartScene}
              onNavigateNode={navigateNode}
            />
          )}

          {selection.mode === 'canvas' && (
            <CanvasGrid
              entries={frames}
              variants={variants}
              selectedFrameName={activeFrame?.name}
              selectedStateKey={selection.stateKey}
              focusRequest={canvasFocus}
              onSelectFrame={handleCanvasSelectFrame}
              onOpenFrame={handleCanvasOpenFrame}
            />
          )}
        </div>
      </main>
    </div>
    </>
  )
}
