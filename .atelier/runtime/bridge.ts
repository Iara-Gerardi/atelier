/**
 * Frame-document side of the bridge. Messages go to the parent window only,
 * addressed to the shell's origin; incoming messages are accepted only from
 * the parent window and that origin.
 */
import { CHANNEL, isEnvelope, type FrameMessage, type HostMessage } from './protocol'

let session: string | null = null
let parentOrigin = '*'

export function connectBridge(id: string, origin: string): void {
  session = id
  parentOrigin = origin
}

/** True inside a frame document connected to a shell. */
export function bridgeConnected(): boolean {
  return session !== null && typeof window !== 'undefined' && window.parent !== window
}

export function postToHost(message: FrameMessage): void {
  if (!bridgeConnected()) return
  try {
    window.parent.postMessage({ ...message, channel: CHANNEL, session }, parentOrigin)
  } catch {
    // Non-cloneable payloads are dropped rather than breaking the frame.
  }
}

export function onHostMessage(handler: (message: HostMessage) => void): () => void {
  const listener = (event: MessageEvent) => {
    if (event.source !== window.parent || (parentOrigin !== '*' && event.origin !== parentOrigin)) return
    if (!isEnvelope(event.data) || event.data.session !== session) return
    handler(event.data as unknown as HostMessage)
  }
  window.addEventListener('message', listener)
  return () => window.removeEventListener('message', listener)
}
