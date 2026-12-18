/**
 * Overview thumbnails (A6, A7, A12, A14).
 *
 * Every thumbnail is captured by a hidden **capture document**: the same frame
 * document a live frame uses (same guards, network mocks, providers, route,
 * scenario steps and outcome classification), rendered off-screen in a fresh
 * realm per task, so nothing leaks from one task to the next. The document
 * waits for the shared settle signal (bounded by a budget), snapshots itself
 * and posts the snapshot with its diagnosis.
 *
 * - Only settled results are cached, for the whole session. A result that is
 *   still waiting, or a capture that timed out, is shown with its badge and
 *   retried twice with a longer budget; after that a Retry button remains.
 * - Cache keys carry the frame module's data version, the state, the variant
 *   values and the viewport. The dev server reports which frames a file
 *   change affects (`atelier:frames-changed`), so an edit recaptures only
 *   those frames.
 * - Tasks run by priority (cells in view first, then the selection), one or
 *   two at a time depending on the machine.
 */
import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { frameDocumentUrl, frameOrigin, newSessionId, renderRequest } from './host/frameUrl'
import type { Diagnosis } from './runtime/diagnose'
import { isEnvelope, serializeViewport, viewportSize, type FrameInfo, type FrameMessage } from './runtime/protocol'
import type { FrameViewport } from './registry/types'
import type { SnapshotSheet } from './runtime/snapshot'

export interface FrozenSnapshot {
  html: string
  width: number
  height: number
  /** Stylesheets adopted by the thumbnail's shadow root (shared between thumbnails with the same CSS). */
  sheets: CSSStyleSheet[]
}

export interface Thumbnail {
  snapshot?: FrozenSnapshot
  diagnosis: Diagnosis
  /** Settled: cached for the session and never retried. */
  final: boolean
  attempts: number
  /** Retries are exhausted; the cell offers a Retry button. */
  exhausted: boolean
}

export interface SnapshotTask {
  /** Cache key, from {@link snapshotKey}. */
  key: string
  frame: FrameInfo
  state: string
  /** Every axis with its value for this cell. */
  variants: Record<string, string>
  /** Lower runs first. */
  priority: number
}

/** Capture viewport for frames whose `meta.viewport` is `auto` or unset. */
export const CAPTURE_VIEWPORT = { width: 1024, height: 768 }
const BUDGETS_MS = [4000, 7000, 10000]
const BACKOFF_MS = [0, 600, 1500]
const DOCUMENT_TIMEOUT_MS = 20000

// ---------------------------------------------------------------------------
// Data versions (per frame module)
// ---------------------------------------------------------------------------

const versions = new Map<string, number>()
let globalVersion = 0
let versionTick = 0
const versionListeners = new Set<() => void>()

function bumpVersions(change: { frames: string[]; all: boolean }) {
  if (change.all) globalVersion += 1
  for (const file of change.frames) versions.set(file, (versions.get(file) ?? 0) + 1)
  versionTick += 1
  for (const listener of versionListeners) listener()
}

if (import.meta.hot) {
  import.meta.hot.on('atelier:frames-changed', (change: { frames: string[]; all: boolean }) => bumpVersions(change))
}

/** Re-renders the caller when a frame's data version changes. */
export function useFrameVersions(): number {
  return useSyncExternalStore(
    (listener) => { versionListeners.add(listener); return () => { versionListeners.delete(listener) } },
    () => versionTick,
  )
}

function captureViewport(frame: FrameInfo): FrameViewport {
  return frame.viewport && viewportSize(frame.viewport) ? frame.viewport : CAPTURE_VIEWPORT
}

/**
 * Cache key of one thumbnail: frame module and its data version, state,
 * the values of the axes that apply to the frame, and the capture viewport.
 */
export function snapshotKey(frame: FrameInfo, state: string, variants: Record<string, string>): string {
  const axes = frame.axes.filter((axis) => axis in variants).map((axis) => `${axis}=${variants[axis]}`).join(',')
  const version = `${globalVersion}.${versions.get(frame.file) ?? 0}`
  return `${frame.file}@${version}::${frame.name}::${state}::${axes}::${serializeViewport(captureViewport(frame))}`
}

// ---------------------------------------------------------------------------
// Stylesheets shared between thumbnails
// ---------------------------------------------------------------------------

const sheetCache = new Map<string, CSSStyleSheet>()

function adoptSheet(sheet: SnapshotSheet): CSSStyleSheet {
  let constructed = sheetCache.get(sheet.hash)
  if (!constructed) {
    constructed = new CSSStyleSheet()
    // Shadow roots do not match :root, html or body; map them to :host so theme variables apply.
    constructed.replaceSync(sheet.text.replace(/(^|[\s,}])(:root|html|body)(?=[\s,{.:[])/g, '$1:host'))
    sheetCache.set(sheet.hash, constructed)
  }
  return constructed
}

// ---------------------------------------------------------------------------
// Capture queue (session-wide)
// ---------------------------------------------------------------------------

interface Job {
  session: string
  task: SnapshotTask
  attempt: number
  src: string
  size: { width: number; height: number }
  timer: ReturnType<typeof setTimeout>
}

function timeoutDiagnosis(): Diagnosis {
  return { kind: 'timeout', detail: 'The capture document did not report within 20 s', evidence: [], settled: false }
}

class CaptureQueue {
  private tasks: SnapshotTask[] = []
  /** Settled results (session cache) and the latest non-final ones. */
  readonly results = new Map<string, Thumbnail>()
  private readonly retryAt = new Map<string, number>()
  readonly active = new Map<string, Job>()
  private readonly listeners = new Set<() => void>()
  private tick = 0
  private pumpTimer: ReturnType<typeof setTimeout> | undefined
  /** Captures started, by key (for tests and diagnostics). */
  readonly started = new Map<string, number>()

  constructor(private readonly concurrency: number) {
    if (typeof window !== 'undefined') window.addEventListener('message', (event) => this.onMessage(event))
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  snapshotTick(): number {
    return this.tick
  }

  private emit() {
    this.tick += 1
    for (const listener of this.listeners) listener()
  }

  setTasks(tasks: SnapshotTask[]) {
    this.tasks = tasks
    const wanted = new Set(tasks.map((task) => task.key))
    // Captures nobody shows any more are dropped; their results stay cached if final.
    for (const [session, job] of this.active) {
      if (!wanted.has(job.task.key)) this.finish(session)
    }
    this.pump()
  }

  retry(key: string) {
    const current = this.results.get(key)
    if (!current || current.final) return
    this.results.set(key, { ...current, attempts: 0, exhausted: false })
    this.retryAt.delete(key)
    this.emit()
    this.pump()
  }

  private pump() {
    clearTimeout(this.pumpTimer)
    const now = performance.now()
    const busy = new Set([...this.active.values()].map((job) => job.task.key))
    let nextWake = Infinity
    const candidates = this.tasks
      .filter((task) => {
        if (busy.has(task.key)) return false
        const result = this.results.get(task.key)
        if (result?.final || result?.exhausted) return false
        const at = this.retryAt.get(task.key) ?? 0
        if (at > now) { nextWake = Math.min(nextWake, at); return false }
        return true
      })
      .map((task, index) => ({ task, index }))
      .sort((a, b) => a.task.priority - b.task.priority || a.index - b.index)
    let changed = false
    for (const { task } of candidates) {
      if (this.active.size >= this.concurrency) break
      this.start(task)
      changed = true
    }
    if (nextWake !== Infinity) this.pumpTimer = setTimeout(() => this.pump(), nextWake - now + 5)
    if (changed) this.emit()
  }

  private start(task: SnapshotTask) {
    const attempt = this.results.get(task.key)?.attempts ?? 0
    const session = newSessionId('capture')
    const request = renderRequest({
      session, frame: task.frame, stateKey: task.state, variants: task.variants,
      capture: { budgetMs: BUDGETS_MS[Math.min(attempt, BUDGETS_MS.length - 1)] },
    })
    const size = viewportSize(captureViewport(task.frame)) ?? CAPTURE_VIEWPORT
    const timer = setTimeout(() => this.store(session, undefined, timeoutDiagnosis()), DOCUMENT_TIMEOUT_MS)
    this.active.set(session, { session, task, attempt, src: frameDocumentUrl(request), size, timer })
    this.started.set(task.key, (this.started.get(task.key) ?? 0) + 1)
  }

  private finish(session: string) {
    const job = this.active.get(session)
    if (!job) return
    clearTimeout(job.timer)
    this.active.delete(session)
    this.emit()
  }

  private store(session: string, snapshot: FrozenSnapshot | undefined, diagnosis: Diagnosis) {
    const job = this.active.get(session)
    if (!job) return
    const attempts = job.attempt + 1
    const final = diagnosis.settled
    const exhausted = !final && attempts >= BUDGETS_MS.length
    const previous = this.results.get(job.task.key)
    this.results.set(job.task.key, { snapshot: snapshot ?? previous?.snapshot, diagnosis, final, attempts, exhausted })
    if (!final && !exhausted) this.retryAt.set(job.task.key, performance.now() + BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)])
    this.finish(session)
    this.pump()
  }

  private onMessage(event: MessageEvent) {
    if (event.origin !== frameOrigin() || !isEnvelope(event.data)) return
    const session = event.data.session
    if (!this.active.has(session)) return
    const message = event.data as unknown as FrameMessage
    if (message.type !== 'snapshot') return
    const { snapshot, diagnosis } = message
    this.store(session, {
      html: snapshot.html,
      width: snapshot.width,
      height: snapshot.height,
      sheets: snapshot.sheets.map(adoptSheet),
    }, diagnosis)
  }
}

function defaultConcurrency(): number {
  const cores = typeof navigator === 'undefined' ? 2 : navigator.hardwareConcurrency || 2
  return cores > 8 ? 3 : cores > 4 ? 2 : 1
}

const queue = new CaptureQueue(defaultConcurrency())

/** Number of captures started per key in this session (tests read it through `window.__atelierCaptures`). */
if (typeof window !== 'undefined') (window as unknown as { __atelierCaptures?: () => Record<string, number> }).__atelierCaptures = () => Object.fromEntries(queue.started)

/**
 * Thumbnails for `tasks`, captured in priority order. Returns the results by
 * key, the hidden capture documents to render, and a retry handle.
 */
export function useFrozenSnapshots(tasks: readonly SnapshotTask[]): {
  results: Record<string, Thumbnail>
  stage: ReactNode
  retry: (key: string) => void
} {
  const tick = useSyncExternalStore((listener) => queue.subscribe(listener), () => queue.snapshotTick())
  useEffect(() => { queue.setTasks([...tasks]) }, [tasks])
  useEffect(() => () => queue.setTasks([]), [])

  const results = useMemo(() => {
    const out: Record<string, Thumbnail> = {}
    for (const task of tasks) {
      const result = queue.results.get(task.key)
      if (result) out[task.key] = result
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, tick])

  const jobs = [...queue.active.values()]
  const stage = jobs.length ? (
    // In the viewport but invisible: off-screen documents may get their animation frames throttled.
    <div aria-hidden="true" data-atelier-capture-stage="" style={{ position: 'fixed', left: 0, top: 0, width: 0, height: 0, overflow: 'visible', opacity: 0, pointerEvents: 'none', zIndex: -1 }}>
      {jobs.map((job) => (
        <iframe
          key={job.session}
          src={job.src}
          title="Atelier capture document"
          data-atelier-capture-session={job.session}
          data-atelier-capture-key={job.task.key}
          sandbox="allow-scripts allow-same-origin"
          inert
          tabIndex={-1}
          style={{ position: 'absolute', left: 0, top: 0, width: job.size.width, height: job.size.height, border: 0 }}
        />
      ))}
    </div>
  ) : null
  return { results, stage, retry: (key) => queue.retry(key) }
}
