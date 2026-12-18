/**
 * The shell learns which frames exist from a hidden manifest document that
 * loads every frame module under the in-frame guards (the shell itself never
 * imports project code). The document stays mounted and re-sends the
 * manifest when frame modules change.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isEnvelope, type FrameMessage, type Manifest } from '../runtime/protocol'
import { frameOrigin, manifestDocumentUrl, newSessionId } from './frameUrl'

const MANIFEST_TIMEOUT_MS = 60000

export function useManifest(): { manifest: Manifest | null; error: string | null; element: ReactNode } {
  const [attempt, setAttempt] = useState(0)
  const session = useMemo(() => newSessionId('manifest'), [attempt])
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const loads = useRef(0)

  useEffect(() => {
    loads.current = 0
    const timer = setTimeout(() => setError((current) => current ?? 'Frame modules did not finish loading within 60 s.'), MANIFEST_TIMEOUT_MS)
    function onMessage(event: MessageEvent) {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== frameOrigin()) return
      if (!isEnvelope(event.data) || event.data.session !== session) return
      const message = event.data as unknown as FrameMessage
      if (message.type === 'manifest') {
        clearTimeout(timer)
        setError(null)
        setManifest(message.manifest)
      }
      if (message.type === 'reset-request') setAttempt((n) => n + 1)
    }
    window.addEventListener('message', onMessage)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [session])

  const element = (
    <iframe
      key={session}
      ref={iframeRef}
      src={manifestDocumentUrl(session)}
      title="Atelier frame manifest"
      sandbox="allow-scripts allow-same-origin"
      aria-hidden="true"
      tabIndex={-1}
      onLoad={() => { if (++loads.current > 1) setAttempt((n) => n + 1) }}
      data-atelier-manifest=""
      style={{ position: 'fixed', left: -10000, top: 0, width: 800, height: 600, border: 0, opacity: 0, pointerEvents: 'none' }}
    />
  )
  return { manifest, error, element }
}
