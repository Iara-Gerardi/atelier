/**
 * Shell side of a live frame (A1): an iframe whose document runs the frame
 * state with the in-frame runtime, plus the toolbar (outcome badge, viewport,
 * close overlays, reset) and the diagnostics log. One fresh document per
 * render key (frame, state, relevant variants, viewport, scene node), which
 * also resets module-level mock state.
 *
 * Talks to the document only through the typed bridge; never touches its DOM.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FrameViewport } from '../registry/types'
import { mergeRoute } from '../runtime/route'
import { isProblem, KIND_LABELS, type Diagnosis, type OutcomeKind } from '../runtime/diagnose'
import {
  CHANNEL, isEnvelope, serializeViewport, viewportSize, VIEWPORT_PRESETS,
  type FrameInfo, type FrameMessage, type HostMessage, type NavigationVia,
  type NetworkLogEntry, type RenderRequest, type SceneRequest, type SerializedError,
} from '../runtime/protocol'
import { frameDocumentUrl, frameOrigin, newSessionId } from './frameUrl'
import { createWatchdog } from './watchdog'

export interface LogEntry {
  at: number
  kind: 'network' | 'navigation' | 'blocked' | 'error' | 'lifecycle'
  text: string
  severity: 'info' | 'warning' | 'error'
}

export interface FrameHostProps {
  frame: FrameInfo
  stateKey: string
  /** Every axis with its current value; only `frame.axes` affect the render key. */
  variants: Record<string, string>
  viewport: FrameViewport
  onViewportChange?: (viewport: FrameViewport) => void
  scene?: SceneRequest
  /**
   * A navigation the frame attempted. Return what happened, for the log
   * (e.g. `dispatched success`). Without a handler it is logged as blocked.
   */
  onNavigate?: (href: string, via: NavigationVia) => string
  /** An outcome dispatched by frame code (scene Button, `useSceneOutcome`). Returns the log line. */
  onDispatch?: (outcomeId: string) => string | void
}

const MAX_LOG = 300
const BOOT_TIMEOUT_MS = 20000

const KIND_STYLES: Record<OutcomeKind, string> = {
  booting: 'bg-gray-100 text-gray-600',
  ready: 'bg-emerald-50 text-emerald-700',
  empty: 'bg-slate-100 text-slate-700',
  waiting: 'bg-sky-50 text-sky-700',
  'render-error': 'bg-red-50 text-red-700',
  'app-error': 'bg-orange-50 text-orange-700',
  'server-only': 'bg-red-50 text-red-700',
  'async-component': 'bg-red-50 text-red-700',
  redirect: 'bg-indigo-50 text-indigo-700',
  'not-found': 'bg-slate-100 text-slate-700',
  'navigation-blocked': 'bg-amber-50 text-amber-800',
  'network-blocked': 'bg-amber-50 text-amber-800',
  'request-storm': 'bg-red-50 text-red-700',
  'broken-media': 'bg-orange-50 text-orange-700',
  timeout: 'bg-red-50 text-red-700',
  unresponsive: 'bg-red-50 text-red-700',
}

function networkText(entry: NetworkLogEntry): string {
  const status = entry.status ? ` ${entry.status}` : ''
  const via = entry.mock ? ` · ${entry.mock}` : ''
  const count = entry.count > 1 ? ` ×${entry.count}` : ''
  return `${entry.result.toUpperCase()}${status} ${entry.method} ${entry.url}${via}${count}`
}

function errorText(source: string, error: SerializedError): string {
  return `${source}: ${error.name && error.name !== 'Error' ? error.name + ': ' : ''}${error.message}`
}

export function OutcomeBadge({ diagnosis, className = '' }: { diagnosis: Diagnosis; className?: string }) {
  return (
    <span
      data-atelier-outcome-badge={diagnosis.kind}
      title={[diagnosis.detail, diagnosis.hint].filter(Boolean).join('\n\n')}
      className={`inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-[11px] font-medium ${KIND_STYLES[diagnosis.kind]} ${className}`}
    >
      {KIND_LABELS[diagnosis.kind]}
      {diagnosis.kind !== 'ready' && diagnosis.detail !== KIND_LABELS[diagnosis.kind] && (
        <span className="truncate font-normal opacity-80">· {diagnosis.detail}</span>
      )}
    </span>
  )
}

export default function FrameHost({
  frame, stateKey, variants, viewport, onViewportChange, scene, onNavigate, onDispatch,
}: FrameHostProps) {
  const [resets, setResets] = useState(0)
  const relevant = useMemo(
    () => Object.fromEntries(frame.axes.filter((axis) => axis in variants).map((axis) => [axis, variants[axis]])),
    [frame.axes, variants],
  )
  const docKey = JSON.stringify([frame.file, stateKey, relevant, serializeViewport(viewport), scene?.name, scene?.node, scene?.outcomes.map((o) => o.id), resets])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const session = useMemo(() => newSessionId('frame'), [docKey])
  const stateInfo = frame.states[stateKey]
  const request: RenderRequest = useMemo(() => ({
    session,
    file: frame.file,
    frame: frame.name,
    state: stateKey,
    variants,
    parentOrigin: location.origin,
    scene,
    route: mergeRoute(frame.route, stateInfo?.route),
    storage: stateInfo?.storage,
    cookies: stateInfo?.cookies,
  // Variants outside `frame.axes` must not remount the document.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [session])
  const src = useMemo(() => frameDocumentUrl(request), [request])

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null)
  const [status, setStatus] = useState<'loading' | 'booted' | 'unresponsive' | 'timeout'>('loading')
  const [log, setLog] = useState<LogEntry[]>([])
  const [logOpen, setLogOpen] = useState(false)
  const loads = useRef(0)
  const onNavigateRef = useRef(onNavigate)
  const onDispatchRef = useRef(onDispatch)
  onNavigateRef.current = onNavigate
  onDispatchRef.current = onDispatch

  const append = useCallback((entry: Omit<LogEntry, 'at'>) => {
    setLog((previous) => [...previous.slice(-(MAX_LOG - 1)), { ...entry, at: Date.now() }])
  }, [])
  const reset = useCallback(() => setResets((n) => n + 1), [])

  const post = useCallback((message: HostMessage) => {
    iframeRef.current?.contentWindow?.postMessage({ ...message, channel: CHANNEL, session }, frameOrigin())
  }, [session])

  useEffect(() => {
    setDiagnosis(null)
    setStatus('loading')
    setLog([])
    loads.current = 0
    const watchdog = createWatchdog({
      send: (seq) => post({ type: 'ping', seq }),
      onChange: (responsive) => {
        setStatus(responsive ? 'booted' : 'unresponsive')
        append({ kind: 'lifecycle', severity: responsive ? 'info' : 'error', text: responsive ? 'Frame responds again' : 'Frame stopped responding (no heartbeat for 3 s)' })
      },
    })
    const bootTimer = setTimeout(() => setStatus((current) => (current === 'loading' ? 'timeout' : current)), BOOT_TIMEOUT_MS)
    function onMessage(event: MessageEvent) {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== frameOrigin()) return
      if (!isEnvelope(event.data) || event.data.session !== session) return
      const message = event.data as unknown as FrameMessage
      switch (message.type) {
        case 'boot':
          setStatus('booted')
          watchdog.start()
          break
        case 'pong':
          watchdog.pong(message.seq)
          break
        case 'diagnosis':
          setDiagnosis(message.diagnosis)
          break
        case 'network':
          append({ kind: 'network', severity: message.entry.result === 'mocked' || message.entry.result === 'passthrough' ? 'info' : 'warning', text: networkText(message.entry) })
          break
        case 'navigate': {
          const outcome = onNavigateRef.current?.(message.href, message.via) ?? 'blocked (kept in the workbench)'
          append({ kind: 'navigation', severity: outcome.startsWith('dispatched') ? 'info' : 'warning', text: `${message.via} → ${message.href}: ${outcome}` })
          break
        }
        case 'dispatch': {
          const result = onDispatchRef.current?.(message.outcomeId) ?? 'not in a scene'
          append({ kind: 'navigation', severity: result.startsWith('dispatched') ? 'info' : 'warning', text: `dispatch ${message.outcomeId}: ${result}` })
          break
        }
        case 'blocked':
          append({ kind: 'blocked', severity: 'warning', text: `${message.api} blocked${message.detail ? `: ${message.detail}` : ''}` })
          break
        case 'error':
          append({ kind: 'error', severity: message.source === 'recoverable' ? 'warning' : 'error', text: errorText(message.source, message.error) })
          break
        case 'reset-request':
          append({ kind: 'lifecycle', severity: 'info', text: message.reason })
          reset()
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      watchdog.stop()
      clearTimeout(bootTimer)
    }
  }, [session, post, append, reset])

  // Backstop for browsers without the Navigation API: a second `load` means
  // the document navigated away; put the frame back.
  const onLoad = useCallback(() => {
    loads.current += 1
    if (loads.current > 1) {
      append({ kind: 'navigation', severity: 'warning', text: 'The frame document navigated away; it was restored.' })
      reset()
    }
  }, [append, reset])

  let shown: Diagnosis = diagnosis ?? { kind: 'booting', detail: 'Starting the frame document…', evidence: [], settled: false }
  if (status === 'unresponsive') shown = { kind: 'unresponsive', detail: 'No heartbeat for 3 s: the frame is busy or hung', evidence: [], settled: false }
  if (status === 'timeout') shown = { kind: 'timeout', detail: 'The frame document did not start within 20 s', evidence: [], settled: true }
  const size = viewportSize(viewport)
  const problems = log.filter((entry) => entry.severity !== 'info').length
  const title = `${frame.name} · ${stateKey}`

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div role="toolbar" aria-label="Frame tools" className="flex shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-4 py-1.5 text-xs">
        <span className="sr-only" aria-live="polite">Outcome: {KIND_LABELS[shown.kind]}</span>
        <OutcomeBadge diagnosis={shown} className="min-w-0" />
        <span className="ml-auto" />
        <label className="flex items-center gap-1 text-gray-500">
          <span>Viewport</span>
          <select
            aria-label="Viewport"
            value={serializeViewport(viewport)}
            onChange={(event) => onViewportChange?.(event.target.value as FrameViewport)}
            className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-gray-700"
          >
            {Object.entries(VIEWPORT_PRESETS).map(([name, preset]) => (
              <option key={name} value={name}>{preset ? `${name} · ${preset.width}×${preset.height}` : 'auto · fill'}</option>
            ))}
            {typeof viewport === 'object' && <option value={serializeViewport(viewport)}>{viewport.width}×{viewport.height}</option>}
          </select>
        </label>
        <button type="button" onClick={() => post({ type: 'close-overlays' })} title="Hide portals, dialogs and scroll or pointer locks inside the frame" className="rounded-md px-2 py-1 text-gray-600 hover:bg-gray-100">
          Close overlays
        </button>
        <button type="button" onClick={reset} title="Reload the frame document from scratch" className="rounded-md px-2 py-1 text-gray-600 hover:bg-gray-100">
          Reset frame
        </button>
        <button type="button" aria-expanded={logOpen} onClick={() => setLogOpen((open) => !open)} className="rounded-md px-2 py-1 text-gray-600 hover:bg-gray-100">
          Log{problems ? ` (${problems})` : ''}
        </button>
      </div>
      {isProblem(shown.kind) && shown.hint && (
        <div role="note" className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-900">
          <span className="font-medium">{KIND_LABELS[shown.kind]}:</span> {shown.hint}
        </div>
      )}
      <div className={`relative flex min-h-0 flex-1 overflow-auto ${size ? 'items-start justify-center bg-gray-100 p-6' : 'bg-white'}`}>
        <iframe
          key={session}
          ref={iframeRef}
          src={src}
          title={title}
          onLoad={onLoad}
          sandbox="allow-scripts allow-same-origin allow-forms"
          data-atelier-frame-host=""
          data-atelier-frame={frame.name}
          data-atelier-state={stateKey}
          data-atelier-session={session}
          data-atelier-outcome={shown.kind}
          data-atelier-settled={shown.settled ? '' : undefined}
          style={size
            ? { width: size.width, height: size.height, flex: 'none', border: 0, background: 'white', boxShadow: '0 1px 4px rgba(0,0,0,.12)' }
            : { width: '100%', height: '100%', border: 0, display: 'block', background: 'white' }}
        />
      </div>
      {logOpen && (
        <div role="log" aria-label="Frame log" className="max-h-[40%] shrink-0 overflow-auto border-t border-gray-200 bg-gray-50 px-4 py-2 font-mono text-[11px] leading-5">
          {log.length === 0 && <p className="text-gray-400">No requests, navigations or errors yet.</p>}
          {log.map((entry, index) => (
            <p key={index} className={entry.severity === 'error' ? 'text-red-700' : entry.severity === 'warning' ? 'text-amber-800' : 'text-gray-600'}>
              <span className="mr-2 text-gray-400">{entry.kind}</span>{entry.text}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
