import type { ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'

interface Hint {
  test: RegExp
  text: string
}

/** Known failure modes of rendering app code in the browser-only preview. */
const HINTS: Hint[] = [
  {
    test: /async Client Component|async\/await is not yet supported/i,
    text:
      'This frame renders an async Server Component. The preview runs in the browser, where React cannot render async components. Render the presentational (client) component in the frame and pass it the data the server component would have fetched.',
  },
  {
    test: /server-only|cannot be imported from a Client Component/i,
    text:
      'This frame imports server-only code. Mock that module under .atelier/mocks/ (same path as the real import) so the preview gets a browser-safe version.',
  },
  {
    test: /is not a function|is not defined|Cannot read propert/i,
    text:
      'A dependency may be missing in the preview. If the component calls a server action or hook, add a mock under .atelier/mocks/ with the same exports.',
  },
]

function FrameErrorFallback({ error, resetErrorBoundary, frameName, stateKey }: FallbackProps & { frameName: string; stateKey: string }) {
  const err = error instanceof Error ? error : new Error(String(error))
  const hint = HINTS.find((h) => h.test.test(err.message))
  return (
    <div role="alert" className="atelier-ui w-full max-w-2xl rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-900">
      <p className="font-semibold">
        {frameName} @ {stateKey} failed to render
      </p>
      <p className="mt-2 font-mono text-xs break-words">{err.message}</p>
      {hint && <p className="mt-3 text-red-800">{hint.text}</p>}
      {err.stack && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-red-700">Stack trace</summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded bg-white/70 p-2 text-[11px] leading-snug">{err.stack}</pre>
        </details>
      )}
      <button
        type="button"
        onClick={resetErrorBoundary}
        className="mt-4 appearance-none rounded-md border-0 bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
      >
        Retry
      </button>
    </div>
  )
}

/**
 * Isolates one frame render: an exception shows an error card in place of the
 * frame instead of unmounting the whole workbench. Remounts (and so resets)
 * whenever the frame, state or variants change, because the parent is keyed.
 */
export default function FrameErrorBoundary({ frameName, stateKey, children }: { frameName: string; stateKey: string; children: ReactNode }) {
  return (
    <ErrorBoundary
      fallbackRender={(props) => <FrameErrorFallback {...props} frameName={frameName} stateKey={stateKey} />}
    >
      {children}
    </ErrorBoundary>
  )
}
