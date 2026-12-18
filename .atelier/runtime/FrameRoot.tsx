/**
 * React tree of a frame document: error boundary → root Suspense →
 * project providers → scene action context → the state's render(). The
 * state's `render()` is only ever called inside `StateContent`, a component
 * below the boundary, so a throwing render shows the error card instead of
 * unmounting the document (A2).
 *
 * Styles are inline: frame documents load the host's stylesheet, never the
 * workbench's.
 */
import { Suspense, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import type { ComponentState, ProviderProps, VariantKey, VariantValues } from '../registry/types'
import { SceneActionContext, type SceneActionContextValue } from '../SceneActionContext'
import { redirectTarget } from './errors'
import { serializeError } from './protocol'

const card: CSSProperties = {
  boxSizing: 'border-box', width: '100%', maxWidth: 640, padding: 20, borderRadius: 8,
  font: '400 14px/1.5 system-ui, sans-serif', textAlign: 'left',
}

function ErrorCard({ error, resetErrorBoundary, frame, state }: FallbackProps & { frame: string; state: string }) {
  const serialized = serializeError(error)
  const redirect = redirectTarget(serialized)
  if (redirect !== null || serialized.digest === 'ATELIER_NOT_FOUND') {
    return (
      <div data-atelier-ui="" role="status" style={{ ...card, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#334155' }}>
        <p style={{ margin: 0, fontWeight: 600 }}>
          {redirect !== null ? `redirect(${JSON.stringify(redirect)})` : 'notFound()'}
        </p>
        <p style={{ margin: '6px 0 0' }}>
          {redirect !== null
            ? 'The component redirected while rendering. In a scene, an outcome with this href is dispatched.'
            : 'The component rendered Next.js notFound().'}
        </p>
      </div>
    )
  }
  return (
    <div data-atelier-ui="" role="alert" style={{ ...card, border: '1px solid #fecaca', background: '#fef2f2', color: '#7f1d1d' }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{frame} @ {state} failed to render</p>
      <p style={{ margin: '8px 0 0', font: '12px/1.4 ui-monospace, monospace', wordBreak: 'break-word' }}>{serialized.message}</p>
      {serialized.stack && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12 }}>Stack trace</summary>
          <pre style={{ maxHeight: 240, overflow: 'auto', fontSize: 11, whiteSpace: 'pre-wrap' }}>{serialized.stack}</pre>
        </details>
      )}
      <button
        type="button"
        onClick={resetErrorBoundary}
        style={{ marginTop: 12, padding: '6px 12px', border: 0, borderRadius: 6, background: '#dc2626', color: 'white', font: '500 12px system-ui, sans-serif', cursor: 'pointer' }}
      >
        Retry
      </button>
    </div>
  )
}

function StateContent({ state, variants }: { state: ComponentState<VariantKey>; variants: Record<string, string> }) {
  return <>{state.render({ variants: variants as VariantValues })}</>
}

export interface FrameRootProps {
  frame: string
  stateKey: string
  state: ComponentState<VariantKey>
  variants: Record<string, string>
  Providers?: ComponentType<ProviderProps>
  scene?: SceneActionContextValue
}

export function FrameRoot({ frame, stateKey, state, variants, Providers, scene }: FrameRootProps) {
  let content: ReactNode = <StateContent state={state} variants={variants} />
  if (scene) content = <SceneActionContext.Provider value={scene}>{content}</SceneActionContext.Provider>
  if (Providers) {
    content = <Providers frame={frame} state={stateKey} variants={variants as VariantValues}>{content}</Providers>
  }
  return (
    <ErrorBoundary fallbackRender={(props) => <ErrorCard {...props} frame={frame} state={stateKey} />}>
      <Suspense fallback={<span data-atelier-suspense-fallback="" hidden />}>{content}</Suspense>
    </ErrorBoundary>
  )
}

/** Shown when the frame module itself cannot be loaded or has no such state. */
export function ModuleError({ title, message }: { title: string; message: string }) {
  return (
    <div data-atelier-ui="" role="alert" style={{ ...card, border: '1px solid #fecaca', background: '#fef2f2', color: '#7f1d1d' }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{title}</p>
      <p style={{ margin: '8px 0 0', font: '12px/1.4 ui-monospace, monospace', wordBreak: 'break-word' }}>{message}</p>
    </div>
  )
}
