/**
 * Scene transitions (A10): which outcome a navigation from a frame document
 * dispatches, and which node an outcome leads to. Pure functions, shared by
 * the scene canvas and its tests.
 */
import type { Outcome, SceneDef, StateKey } from './registry/types'

export interface RoutingOptions {
  /** Next.js `basePath`; stripped from targets and patterns before comparing. */
  basePath?: string
  /** Locale prefixes stripped from the first path segment (`/en/login` → `/login`). */
  locales?: readonly string[]
}

const BASE = 'http://atelier.invalid'

interface Parsed {
  origin: string
  segments: string[]
  query: URLSearchParams
  /** A leading locale (a known locale value, or a `[locale]` pattern segment) was removed. */
  localeStripped: boolean
}

function parse(href: string, options: RoutingOptions): Parsed | null {
  let url: URL
  try { url = new URL(href, BASE + '/') } catch { return null }
  let pathname = url.pathname
  const basePath = options.basePath?.replace(/\/+$/, '')
  if (basePath && (pathname === basePath || pathname.startsWith(basePath + '/'))) pathname = pathname.slice(basePath.length) || '/'
  let segments = pathname.split('/').filter(Boolean).map((segment) => {
    try { return decodeURIComponent(segment) } catch { return segment }
  })
  // Route groups and parallel-route slots are not part of the URL.
  segments = segments.filter((segment) => !/^\(.*\)$/.test(segment) && !segment.startsWith('@'))
  const first = segments[0]
  const localeStripped = first !== undefined && (first === '[locale]' || first === '[[locale]]' || Boolean(options.locales?.includes(first)))
  if (localeStripped) segments = segments.slice(1)
  return { origin: url.origin, segments, query: url.searchParams, localeStripped }
}

type Segment = { kind: 'static'; value: string } | { kind: 'param' } | { kind: 'catch-all'; optional: boolean }

function segmentOf(raw: string): Segment {
  const dynamic = /^\[(\[)?(\.\.\.)?[^\]]+\]?\]$/.exec(raw)
  if (!dynamic) return { kind: 'static', value: raw }
  if (dynamic[2]) return { kind: 'catch-all', optional: Boolean(dynamic[1]) }
  return { kind: 'param' }
}

/** Score of matching `target` path segments against `pattern` segments, or null. */
function matchSegments(pattern: Segment[], target: string[]): number | null {
  if (!pattern.length) return target.length ? null : 1
  const [head, ...rest] = pattern
  if (head.kind === 'catch-all') {
    // A catch-all is only valid as the last segment in Next.js.
    if (rest.length) return null
    if (!target.length) return head.optional ? 1 : null
    return 1
  }
  if (!target.length) return null
  if (head.kind === 'static' && head.value !== target[0]) return null
  const tail = matchSegments(rest, target.slice(1))
  if (tail === null) return null
  return tail + (head.kind === 'static' ? 4 : 2)
}

/**
 * Does a navigation target match an outcome's `href`? Returns a specificity
 * score (higher is more specific) or `null`.
 *
 * - Both sides are parsed as URLs; same-origin paths and relative paths compare
 *   by path, absolute URLs to another origin only match the same origin.
 * - `basePath` and a leading locale segment (one of `locales`, or `[locale]` in
 *   the pattern) are stripped; trailing slashes, hashes and route groups are ignored.
 * - Pattern segments `[x]`, `[...x]` and `[[...x]]` match like Next.js routes.
 * - The target's query is ignored unless the pattern has one: then every
 *   pattern parameter must be present with the same value.
 * - `/` only matches `/` (no prefix matching).
 */
export function matchHref(target: string, pattern: string, options: RoutingOptions = {}): number | null {
  const t = parse(target, options)
  const p = parse(pattern, options)
  if (!t || !p || t.origin !== p.origin) return null
  const segments = p.segments.map(segmentOf)
  let score = matchSegments(segments, t.segments)
  // A `[locale]` pattern segment takes any value when the locales are unknown.
  if (score === null && p.localeStripped && !t.localeStripped && t.segments.length) score = matchSegments(segments, t.segments.slice(1))
  if (score === null) return null
  let queryScore = 0
  for (const [key, value] of p.query) {
    if (!t.query.getAll(key).includes(value)) return null
    queryScore += 1
  }
  return score + queryScore
}

export interface HrefMatch {
  outcome: Outcome
  score: number
}

/** The most specific outcome whose `href` matches; ties go to the first declared. */
export function matchOutcomeByHref(outcomes: readonly Outcome[], target: string, options: RoutingOptions = {}): HrefMatch | undefined {
  let best: HrefMatch | undefined
  for (const outcome of outcomes) {
    if (!outcome.href) continue
    const score = matchHref(target, outcome.href, options)
    if (score !== null && (!best || score > best.score)) best = { outcome, score }
  }
  return best
}

// ---------------------------------------------------------------------------
// Node transitions
// ---------------------------------------------------------------------------

/** Where a scene is: the node, plus the frame/state shown when an outcome has no node of its own. */
export interface ScenePosition {
  nodeId: string
  frame?: string
  state?: StateKey
}

/**
 * Node an outcome leads to: `outcome.to` when set; otherwise the node whose id
 * is the outcome id and shows the outcome's frame (generated scenes); otherwise
 * the only node that shows the outcome's frame and state, or the only node
 * that shows its frame. `undefined` when the scene has no such node.
 */
export function outcomeTarget(scene: SceneDef, outcome: Outcome): string | undefined {
  const nodes = scene.nodes
  if (outcome.to) return nodes[outcome.to] ? outcome.to : undefined
  if (nodes[outcome.id]?.frame === outcome.frame) return outcome.id
  const exact = Object.entries(nodes).filter(([, node]) => node.frame === outcome.frame && node.state === outcome.state)
  if (exact.length === 1) return exact[0][0]
  const byFrame = Object.entries(nodes).filter(([, node]) => node.frame === outcome.frame)
  return byFrame.length === 1 ? byFrame[0][0] : undefined
}

/** Frame and state a position shows (gates aside). */
export function shownAt(scene: SceneDef, position: ScenePosition): { nodeId: string; frame: string; state: StateKey } {
  const node = scene.nodes[position.nodeId]
  return { nodeId: position.nodeId, frame: position.frame ?? node?.frame ?? '', state: position.state ?? node?.state ?? '' }
}

export interface Transition {
  position: ScenePosition
  /** Node reached, when the outcome leads to one. */
  node?: string
  /** One line for the scene log. */
  result: string
  /** The rendered node, frame and state did not change. */
  noop: boolean
}

/**
 * Apply an outcome dispatched at `position`. With a target node the scene
 * moves there (that node's outcomes apply next); without one it stays on the
 * node and shows the outcome's frame and state.
 */
export function applyOutcome(scene: SceneDef, position: ScenePosition, outcome: Outcome): Transition {
  const before = shownAt(scene, position)
  const node = outcomeTarget(scene, outcome)
  let next: ScenePosition
  if (node) {
    const target = scene.nodes[node]
    // The node's own frame and state, unless the outcome asks for another state of it.
    next = outcome.frame === target.frame && (!outcome.state || outcome.state === target.state)
      ? { nodeId: node }
      : { nodeId: node, frame: outcome.frame, state: outcome.state }
  } else {
    next = { nodeId: position.nodeId, frame: outcome.frame, state: outcome.state }
  }
  const after = shownAt(scene, next)
  const noop = before.nodeId === after.nodeId && before.frame === after.frame && before.state === after.state
  const result = noop
    ? `no-op: outcome ${outcome.id} kept ${after.frame} · ${after.state} on node ${after.nodeId}`
    : node
      ? `dispatched ${outcome.id} → node ${node} (${after.frame} · ${after.state})`
      : `dispatched ${outcome.id} → ${after.frame} · ${after.state} (no node shows it; the scene stays on node ${after.nodeId})`
  return { position: next, node, result, noop }
}

declare const __ATELIER_ROUTING__: { basePath: string; locales: string[] } | undefined

/**
 * Routing options of the running workbench: `basePath` and locales from the
 * Atelier config (or `next.config.*`), plus the values of a `locale` axis.
 */
export function workbenchRouting(localeAxisValues: readonly string[] = []): RoutingOptions {
  const configured = typeof __ATELIER_ROUTING__ === 'undefined' ? { basePath: '', locales: [] } : __ATELIER_ROUTING__
  return { basePath: configured.basePath, locales: [...new Set([...configured.locales, ...localeAxisValues])] }
}
