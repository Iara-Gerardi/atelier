/**
 * Where frame documents are served from. By default the shell's own origin.
 * Set `VITE_ATELIER_FRAME_ORIGIN` (e.g. `http://127.0.0.1:5173` while the
 * shell is opened on `http://localhost:5173`) to serve them from another
 * site: the browser then runs them in a separate process (a CPU hang no
 * longer freezes the shell) and partitions their storage natively. The dev
 * server must answer on both host names.
 */
import type { RenderRequest } from '../runtime/protocol'

const configured = (import.meta.env.VITE_ATELIER_FRAME_ORIGIN as string | undefined)?.replace(/\/$/, '')

export function frameOrigin(): string {
  return configured || location.origin
}

const PREVIEW_PATH = typeof location === 'undefined' ? '/.atelier/index.html' : location.pathname

export function frameDocumentUrl(request: RenderRequest): string {
  return `${frameOrigin()}${PREVIEW_PATH}?atelier-frame=${encodeURIComponent(JSON.stringify(request))}`
}

export function manifestDocumentUrl(session: string): string {
  const query = new URLSearchParams({ session, parentOrigin: location.origin })
  return `${frameOrigin()}${PREVIEW_PATH}?atelier-manifest&${query}`
}

export function newSessionId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}
