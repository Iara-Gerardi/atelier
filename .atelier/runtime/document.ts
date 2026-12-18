/**
 * Starts a document that runs project code. `./entry` (and with it every
 * guard) is a static import, so it is evaluated before anything below loads
 * project modules.
 */
import { bootDocument, documentMode } from './entry'

export async function startDocument(): Promise<void> {
  const mode = documentMode(location.search) ?? 'frame'
  const boot = bootDocument(mode)
  if (mode === 'frame') {
    const { renderFrameDocument } = await import('./frame-document')
    await renderFrameDocument(boot)
  } else {
    const { renderManifestDocument } = await import('./manifest-document')
    await renderManifestDocument()
  }
}
