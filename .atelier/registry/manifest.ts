/**
 * Frame manifest: the serializable metadata the shell needs (names, states,
 * axes, route, viewport) without rendering or importing any project code in
 * the shell. Built inside the manifest document from the loaded frame
 * modules and sent over the bridge.
 */
import type { FrameInfo, Manifest, SerializedError } from '../runtime/protocol'
import type { FrameModule, ProvidersModule } from '../runtime/modules'

export type ModuleResult =
  | { file: string; module: FrameModule }
  | { file: string; error: SerializedError }

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

export function frameInfo(file: string, module: FrameModule, providerAxes: readonly string[]): FrameInfo {
  const meta = module.meta
  if (!meta || typeof meta.name !== 'string') throw new Error(`${file} does not export \`meta\` with a \`name\`.`)
  if (!module.default || typeof module.default !== 'object') throw new Error(`${file} has no default export of states.`)
  const variants = [...(meta.variants ?? [])].map(String)
  const states: FrameInfo['states'] = {}
  for (const [key, state] of Object.entries(module.default)) {
    if (!state || typeof state.render !== 'function') throw new Error(`${file}: state "${key}" has no render() function.`)
    const info: FrameInfo['states'][string] = {}
    if (state.description) info.description = state.description
    if (state.route) info.route = structuredClone(state.route) as FrameInfo['states'][string]['route']
    if (state.storage) info.storage = structuredClone(state.storage)
    if (state.cookies) info.cookies = { ...state.cookies }
    states[key] = info
  }
  const info: FrameInfo = {
    name: meta.name,
    category: meta.category ?? 'Uncategorized',
    tags: [...(meta.tags ?? [])],
    variants,
    axes: unique([...providerAxes, ...variants]),
    states,
    file,
  }
  if (meta.route) info.route = structuredClone(meta.route) as FrameInfo['route']
  if (meta.viewport) info.viewport = meta.viewport
  if (meta.layout) info.layout = meta.layout
  return info
}

export function buildManifest(results: readonly ModuleResult[], providers: ProvidersModule): Manifest {
  const providerAxes = unique([...(providers.variants ?? [])].map(String))
  const manifest: Manifest = { frames: [], failures: [], providerAxes, warnings: [] }
  const seen = new Map<string, string>()
  for (const result of [...results].sort((a, b) => a.file.localeCompare(b.file))) {
    if ('error' in result) {
      manifest.failures.push(result)
      continue
    }
    try {
      const info = frameInfo(result.file, result.module, providerAxes)
      const previous = seen.get(info.name)
      if (previous) {
        manifest.warnings.push(`Frame name "${info.name}" is declared by ${previous} and ${result.file}; only the first is shown.`)
        continue
      }
      seen.set(info.name, result.file)
      if (!Object.keys(info.states).length) manifest.warnings.push(`Frame "${info.name}" has no states.`)
      manifest.frames.push(info)
    } catch (error) {
      manifest.failures.push({ file: result.file, error: { name: 'Error', message: error instanceof Error ? error.message : String(error) } })
    }
  }
  return manifest
}
