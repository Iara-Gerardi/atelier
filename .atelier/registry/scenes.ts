/**
 * Scene modules, loaded by the shell. Scene files hold metadata and gate
 * functions only (they must not import app components: they are evaluated in
 * the workbench document, not in a frame document). Each module loads
 * independently, so one broken scene file is reported instead of taking the
 * workbench down.
 */
import type { SceneDef, SceneEntry, SceneMeta } from './types'

interface SceneModule {
  default: SceneDef
  meta: SceneMeta
}

const sceneLoaders: Record<string, () => Promise<SceneModule>> = {
  ...import.meta.glob<SceneModule>('atelier:oldscenes/**/*.scene.tsx'),
  ...import.meta.glob<SceneModule>('atelier:scenes/**/*.scene.tsx'),
}

export interface SceneLoad {
  scenes: SceneEntry[]
  failures: { file: string; message: string }[]
}

export async function loadScenes(): Promise<SceneLoad> {
  const entries = Object.entries(sceneLoaders).sort(([a], [b]) => a.localeCompare(b))
  const results = await Promise.allSettled(entries.map(([, load]) => load()))
  const load: SceneLoad = { scenes: [], failures: [] }
  results.forEach((result, index) => {
    const file = entries[index][0]
    if (result.status === 'rejected') {
      load.failures.push({ file, message: result.reason instanceof Error ? result.reason.message : String(result.reason) })
    } else if (!result.value.meta?.name || !result.value.default?.nodes) {
      load.failures.push({ file, message: 'A scene file must export `meta` and a default SceneDef.' })
    } else {
      load.scenes.push({ ...result.value.meta, scene: result.value.default })
    }
  })
  return load
}

type Listener = (reload: typeof loadScenes) => void
const listeners = new Set<Listener>()

/** Called with the new module's `loadScenes` when a scene file is added, removed or edited. */
export function onScenesChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

if (import.meta.hot) {
  import.meta.hot.accept((next) => {
    if (!next) return
    for (const listener of listeners) listener((next as unknown as { loadScenes: typeof loadScenes }).loadScenes)
  })
}
