import type { FrameViewport, Outcome, SceneEntry, SceneNode, StateKey } from './registry/types'
import type { FrameInfo, NavigationVia } from './runtime/protocol'
import { useState } from 'react'
import { variantAxes, type VariantValues } from './variants'
import FrameHost from './host/FrameHost'
import StateBar from './StateBar'
import { matchOutcomeByHref, workbenchRouting } from './sceneRouting'

/** One line of the scene log: what the frame tried and what the workbench did. */
export interface SceneLogEntry {
  at: number
  /** `link`, `anchor`, `router`, `form`, `location`, `redirect`, `dispatch` (button / useSceneOutcome), `restart`. */
  via: string
  href?: string
  result: string
  severity: 'info' | 'warning'
}

export type DispatchSource = { via: string; href?: string }

interface SceneCanvasProps {
  scene: SceneEntry
  currentNodeId: string
  /** Optional frame override, set after an outcome is dispatched. */
  displayedFrame?: string
  /** Optional state override, set by either an outcome dispatch or StateBar interaction. */
  displayedState?: StateKey
  frames: readonly FrameInfo[]
  variants: VariantValues
  viewport: FrameViewport
  onViewportChange: (viewport: FrameViewport) => void
  /** Dispatch an outcome of the current node; returns the scene-log line. */
  onDispatch: (outcomeId: string, source: DispatchSource) => string
  /** Record a navigation that dispatched nothing. */
  onSceneLog: (entry: Omit<SceneLogEntry, 'at'>) => void
  sceneLog: readonly SceneLogEntry[]
  onStateChange: (state: StateKey) => void
  onRestart: () => void
  /** Navigate the scene to a node (clears any outcome override). */
  onNavigateNode: (nodeId: string) => void
}

function NodeBadge({ nodeId, onClick }: { nodeId: string; onClick?: () => void }) {
  const cls = 'rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-700'
  if (onClick) {
    return (
      <button
        onClick={onClick}
        title={`Go to node ${nodeId}`}
        className={`${cls} cursor-pointer font-mono transition-colors hover:bg-indigo-100 hover:text-indigo-700`}
      >
        {nodeId}
      </button>
    )
  }
  return (
    <code className={cls}>{nodeId}</code>
  )
}

function passesGate(node: SceneNode, variants: VariantValues): boolean {
  if (!node.gate) return true
  try {
    return node.gate({ variants } as Parameters<NonNullable<SceneNode["gate"]>>[0])
  } catch {
    return false
  }
}

/**
 * Filter to outcomes that genuinely change the rendered frame. Outcomes whose
 * `frame` matches the current rendered frame are no-ops in v3 (same-frame
 * state changes are the StateBar's job) and would just confuse the dropdown.
 */
function visibleOutcomes(node: SceneNode, currentFrame: string): Outcome[] {
  return (node.outcomes ?? []).filter((o) => o.frame !== currentFrame)
}

function ErrorPanel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-white p-10 text-sm text-gray-500">
      {children}
    </div>
  )
}

export default function SceneCanvas({
  scene,
  currentNodeId,
  displayedFrame,
  displayedState,
  frames,
  variants,
  viewport,
  onViewportChange,
  onDispatch,
  onSceneLog,
  sceneLog,
  onStateChange,
  onRestart,
  onNavigateNode,
}: SceneCanvasProps) {
  const [logOpen, setLogOpen] = useState(false)
  const intendedNode = scene.scene.nodes[currentNodeId]

  if (!intendedNode) {
    return (
      <ErrorPanel>
        Unknown node <NodeBadge nodeId={currentNodeId} /> in scene "{scene.name}".
      </ErrorPanel>
    )
  }

  const gateOk = passesGate(intendedNode, variants)

  // Resolve the *rendered* node. When the gate fails we render the fallback
  // node inline, but do NOT mutate currentNodeId — that way the user's intent
  // is preserved in the URL and re-evaluating the gate after a variant flip
  // immediately swings the render back to the intended node.
  let renderedNode: SceneNode = intendedNode
  let renderedNodeId = currentNodeId
  let redirected = false

  if (!gateOk) {
    if (!intendedNode.fallback) {
      return (
        <ErrorPanel>
          Node <NodeBadge nodeId={currentNodeId} /> has a failing <code>gate</code> but no{' '}
          <code>fallback</code> declared. Add one to the scene.
        </ErrorPanel>
      )
    }
    const fallbackNode = scene.scene.nodes[intendedNode.fallback]
    if (!fallbackNode) {
      return (
        <ErrorPanel>
          Fallback node <NodeBadge nodeId={intendedNode.fallback} /> referenced by{' '}
          <NodeBadge nodeId={currentNodeId} /> not found in scene.
        </ErrorPanel>
      )
    }
    renderedNode = fallbackNode
    renderedNodeId = intendedNode.fallback
    redirected = true
  }

  // Outcome dispatch ⇒ frame transition. We compute the *actual* frame to
  // render from the displayed-* props (set by dispatch or StateBar). When the
  // gate failed we ignore those overrides — the user is looking at the
  // fallback, any prior outcome is conceptually invalidated.
  const overrideFrame = redirected ? undefined : displayedFrame
  const overrideState = redirected ? undefined : displayedState
  const frameName = overrideFrame ?? renderedNode.frame
  const frame: FrameInfo | undefined = frames.find((e) => e.name === frameName)

  if (!frame) {
    return (
      <ErrorPanel>
        Frame <NodeBadge nodeId={frameName} /> referenced by node{' '}
        <NodeBadge nodeId={renderedNodeId} /> not found in registry.
      </ErrorPanel>
    )
  }

  const availableStates = Object.keys(frame.states)
  let stateKey: StateKey = overrideState ?? renderedNode.state
  // Defensive: if the override state doesn't exist on the new frame (e.g.
  // dispatch from a frame whose state name doesn't transfer to the target),
  // fall back to the frame's first state.
  if (!frame.states[stateKey]) {
    stateKey = availableStates[0] ?? stateKey
  }
  const state = frame.states[stateKey]

  if (!state) {
    return (
      <ErrorPanel>
        Frame <NodeBadge nodeId={frameName} /> has no states defined.
      </ErrorPanel>
    )
  }

  // Outcomes flow from the *intended* (entry) node only. The user is
  // conceptually "at the form" until they restart. Outcomes targeting the
  // rendered frame are dropped (same-frame changes are the StateBar's job).
  // When the gate failed no outcome is in scope.
  const outcomesForContext = redirected ? [] : visibleOutcomes(intendedNode, frameName)

  /**
   * A navigation from the frame document (Link, anchor, router, form,
   * location, redirect). Dispatches the most specific outcome whose `href`
   * matches (basePath, locale prefix, dynamic segments and query normalized),
   * or logs why none did.
   */
  function handleNavigate(href: string, via: NavigationVia): string {
    const routing = workbenchRouting(variantAxes.locale?.values.map((v) => v.value) ?? [])
    const match = matchOutcomeByHref(outcomesForContext, href, routing)
    if (!match) {
      const candidates = outcomesForContext.map((o) => o.href).filter(Boolean)
      const hidden = (intendedNode.outcomes ?? []).filter((o) => o.href && o.frame === frameName).map((o) => o.id)
      const reason = redirected
        ? `ignored: node ${currentNodeId} is gated; no outcome applies to ${href}`
        : `ignored: no outcome matches ${href}${candidates.length ? ` (candidates: ${candidates.join(', ')})` : ' (this node has no outcome with an href)'}`
          + (hidden.length ? `; outcomes targeting the shown frame are skipped: ${hidden.join(', ')}` : '')
      onSceneLog({ via, href, result: reason, severity: 'warning' })
      return reason
    }
    return onDispatch(match.outcome.id, { via, href })
  }

  function handleFrameDispatch(outcomeId: string): string {
    if (!outcomesForContext.some((o) => o.id === outcomeId)) {
      const reason = `ignored: node ${renderedNodeId} has no outcome "${outcomeId}" for ${frameName}`
      onSceneLog({ via: 'dispatch', result: reason, severity: 'warning' })
      return reason
    }
    return onDispatch(outcomeId, { via: 'dispatch' })
  }

  const atInitial =
    currentNodeId === scene.scene.initial && !displayedFrame && !displayedState
  const stateDescriptions = Object.fromEntries(
    Object.entries(frame.states).map(([k, s]) => [k, s.description]),
  )
  const outcomeOverride = Boolean(!redirected && overrideFrame && overrideFrame !== intendedNode.frame)

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div
        role="region"
        aria-label="Scene flow"
        className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-gray-50 px-4 py-1.5 text-[11px] text-gray-500"
      >
        <span className="sr-only">Active node: </span>
        <NodeBadge nodeId={currentNodeId} onClick={() => onNavigateNode(currentNodeId)} />
        {redirected && (
          <>
            <span aria-hidden="true" className="text-gray-300">→</span>
            <NodeBadge nodeId={renderedNodeId} onClick={() => onNavigateNode(renderedNodeId)} />
            <span
              title="Gate redirected"
              className="inline-flex items-center rounded-full bg-amber-50 p-1 text-amber-700"
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <rect x="2.5" y="5.5" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
                <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
              <span className="sr-only">Gate redirected</span>
            </span>
          </>
        )}
        {outcomeOverride ? (
          <>
            <span aria-hidden="true" className="text-gray-300">→</span>
            <span className="font-mono text-indigo-600">
              {frameName}
              <span className="sr-only"> via outcome</span>
            </span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="text-gray-300">/</span>
            <span>{frameName}</span>
          </>
        )}
        <button
          type="button"
          aria-expanded={logOpen}
          onClick={() => setLogOpen((open) => !open)}
          title="Dispatched, ignored and no-op transitions of this scene"
          className={`ml-auto rounded-md px-1.5 py-0.5 transition-colors hover:bg-gray-200/70 ${sceneLog.some((e) => e.severity === 'warning') ? 'text-amber-700' : 'text-gray-500'}`}
        >
          Scene log{sceneLog.length ? ` (${sceneLog.length})` : ''}
        </button>
        <button
          type="button"
          onClick={onRestart}
          disabled={atInitial}
          aria-label="Restart scene"
          title="Restart scene"
          className="rounded-md p-1 text-gray-500 transition-colors hover:bg-gray-200/70 hover:text-gray-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-500"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2.5 8a5.5 5.5 0 1 0 1.4-3.7L2.5 5.7M2.5 2.5v3.2h3.2"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      {logOpen && (
        <div role="log" aria-label="Scene log" className="max-h-40 shrink-0 overflow-auto border-b border-gray-100 bg-white px-4 py-2 font-mono text-[11px] leading-5">
          {sceneLog.length === 0 && <p className="text-gray-400">No transitions yet. Navigations and outcome dispatches from the frame appear here.</p>}
          {sceneLog.map((entry, index) => (
            <p key={index} className={entry.severity === 'warning' ? 'text-amber-800' : 'text-gray-600'}>
              <span className="mr-2 text-gray-400">{entry.via}</span>
              {entry.href ? `${entry.href}: ` : ''}{entry.result}
            </p>
          ))}
        </div>
      )}

      {availableStates.length > 1 && (
        <StateBar
          states={availableStates}
          activeState={stateKey}
          descriptions={stateDescriptions}
          onChange={onStateChange}
        />
      )}

      <FrameHost
        frame={frame}
        stateKey={stateKey}
        variants={variants}
        viewport={viewport}
        onViewportChange={onViewportChange}
        scene={{ name: scene.name, node: renderedNodeId, outcomes: outcomesForContext }}
        onNavigate={handleNavigate}
        onDispatch={handleFrameDispatch}
      />
    </div>
  )
}
