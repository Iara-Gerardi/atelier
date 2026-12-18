/**
 * Hidden document that loads every frame module (with the same guards as a
 * frame document) and reports their metadata to the shell. A module that
 * fails to load becomes a listed failure instead of taking the workbench down.
 */
import { buildManifest, type ModuleResult } from '../registry/manifest'
import { postToHost } from './bridge'
import { serializeError } from './protocol'
import * as initialModules from './modules'

type Modules = typeof initialModules

async function collect(modules: Modules): Promise<void> {
  const results = await Promise.all(Object.entries(modules.frameLoaders).map(async ([file, load]): Promise<ModuleResult> => {
    try {
      return { file, module: await load() }
    } catch (error) {
      return { file, error: serializeError(error) }
    }
  }))
  let providers = {}
  const warnings: string[] = []
  try {
    providers = await modules.loadProviders()
  } catch (error) {
    warnings.push(`atelier/providers.tsx failed to load: ${serializeError(error).message}`)
  }
  const manifest = buildManifest(results, providers)
  manifest.warnings.push(...warnings)
  postToHost({ type: 'manifest', manifest })
}

export async function renderManifestDocument(): Promise<void> {
  const watch = (modules: Modules) => {
    modules.onModulesChanged((next) => {
      watch(next)
      void collect(next)
    })
  }
  watch(initialModules)
  await collect(initialModules)
}
