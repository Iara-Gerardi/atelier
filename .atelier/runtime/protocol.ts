/**
 * Typed postMessage protocol between the workbench shell and the documents
 * that run project code (live frames, the manifest document and, later, the
 * overview stage). Every message carries `channel` and the `session` id of the
 * document it belongs to, and both sides check the sender origin. The shell
 * never touches a frame document's DOM or globals directly, so serving frame
 * documents from another origin (process isolation, see `frameOrigin`) is a
 * configuration change, not a code change.
 */
import type { Outcome, FrameRoute, FrameViewport, StorageSeed } from '../registry/types'
import type { Diagnosis } from './diagnose'
import type { DocumentSnapshot } from './snapshot'

export const CHANNEL = 'atelier:bridge/1'

/** What a live frame document renders. Encoded in the document URL (`?atelier-frame=`). */
export interface RenderRequest {
  session: string
  /** Module key of the frame file (from the manifest). */
  file: string
  frame: string
  state: string
  /** Every registered axis with its current value. */
  variants: Record<string, string>
  /** Origin of the shell, for postMessage targeting. */
  parentOrigin: string
  scene?: SceneRequest
  /** The state's route merged over the frame's (applied before project code runs). */
  route?: FrameRoute
  /** Storage and cookie seeds of the state (applied before project code runs). */
  storage?: StorageSeed
  cookies?: Record<string, string>
  /**
   * Overview capture (A6): render off-screen, wait until the document settles
   * (or `budgetMs` passes), then post a `snapshot` message instead of staying
   * interactive.
   */
  capture?: { budgetMs: number }
}

export interface SceneRequest {
  name: string
  node: string
  /** Outcomes the frame may dispatch (plain data). */
  outcomes: Outcome[]
}

export type NavigationVia = 'link' | 'anchor' | 'form' | 'router' | 'location' | 'redirect' | 'window.open' | 'reload'

export interface NetworkLogEntry {
  at: number
  method: string
  url: string
  /** What the runtime did with the request. */
  result: 'mocked' | 'blocked' | 'passthrough' | 'storm' | 'cap'
  transport: 'fetch' | 'xhr' | 'websocket' | 'eventsource' | 'beacon'
  status?: number
  /** Label or URL pattern of the mock that answered. */
  mock?: string
  /** Number of requests seen for this method + URL (query ignored). */
  count: number
}

export interface SerializedError {
  name: string
  message: string
  stack?: string
  /** Typed Atelier signals: redirect href, server-only API name, … */
  digest?: string
}

export type ErrorSource = 'render' | 'uncaught' | 'window' | 'rejection' | 'console' | 'recoverable' | 'module'

/** Serializable part of one state. */
export interface StateInfo {
  description?: string
  route?: Partial<FrameRoute>
  storage?: StorageSeed
  cookies?: Record<string, string>
}

/** Static description of one frame, read from its module by the manifest document. */
export interface FrameInfo {
  name: string
  category: string
  tags: string[]
  /** Axes the frame opts into (`meta.variants`). */
  variants: string[]
  /** Axes that apply to the frame: provider axes plus `variants`, in that order. */
  axes: string[]
  states: Record<string, StateInfo>
  route?: FrameRoute
  viewport?: FrameViewport
  layout?: 'centered' | 'fullscreen'
  /** Module key used to load the frame in a frame document. */
  file: string
}

export interface Manifest {
  frames: FrameInfo[]
  /** Frame modules that failed to load, with the reason. */
  failures: { file: string; error: SerializedError }[]
  /** Axes exported by `atelier/providers.tsx` as `variants`. */
  providerAxes: string[]
  /** Problems with the manifest itself (duplicate names, unknown provider axes…). */
  warnings: string[]
}

/** Frame document → shell. */
export type FrameMessage =
  | { type: 'boot' }
  | { type: 'manifest'; manifest: Manifest }
  | { type: 'rendered' }
  | { type: 'diagnosis'; diagnosis: Diagnosis }
  | { type: 'network'; entry: NetworkLogEntry }
  | { type: 'navigate'; href: string; via: NavigationVia }
  | { type: 'dispatch'; outcomeId: string }
  | { type: 'blocked'; api: string; detail?: string }
  | { type: 'error'; source: ErrorSource; error: SerializedError }
  | { type: 'pong'; seq: number }
  | { type: 'reset-request'; reason: string }
  | { type: 'snapshot'; snapshot: DocumentSnapshot; diagnosis: Diagnosis; elapsedMs: number }

/** Shell → frame document. */
export type HostMessage =
  | { type: 'ping'; seq: number }
  | { type: 'close-overlays' }

export type Envelope<T> = T & { channel: typeof CHANNEL; session: string }

export function isEnvelope(data: unknown): data is Envelope<{ type: string }> {
  return typeof data === 'object' && data !== null
    && (data as { channel?: unknown }).channel === CHANNEL
    && typeof (data as { session?: unknown }).session === 'string'
    && typeof (data as { type?: unknown }).type === 'string'
}

export const VIEWPORT_PRESETS: Record<Exclude<FrameViewport, object>, { width: number; height: number } | null> = {
  auto: null,
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
}

/** `{width, height}` for a viewport, or `null` for `auto` (fill the canvas). */
export function viewportSize(viewport: FrameViewport | undefined): { width: number; height: number } | null {
  if (!viewport) return null
  if (typeof viewport === 'object') return viewport
  return VIEWPORT_PRESETS[viewport] ?? null
}

/** URL form of a viewport: `auto`, a preset name, or `390x844`. */
export function serializeViewport(viewport: FrameViewport): string {
  return typeof viewport === 'object' ? `${viewport.width}x${viewport.height}` : viewport
}

export function parseViewport(raw: string | null | undefined): FrameViewport | undefined {
  if (!raw) return undefined
  if (raw in VIEWPORT_PRESETS) return raw as FrameViewport
  const match = /^(\d{2,5})x(\d{2,5})$/.exec(raw)
  return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined
}

export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    const digest = (error as { digest?: unknown }).digest
    return { name: error.name, message: error.message, stack: error.stack, digest: typeof digest === 'string' ? digest : undefined }
  }
  return { name: 'Error', message: typeof error === 'string' ? error : safeString(error) }
}

function safeString(value: unknown): string {
  try { return typeof value === 'object' ? JSON.stringify(value) : String(value) } catch { return String(value) }
}
