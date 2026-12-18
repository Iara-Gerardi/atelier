import { existsSync } from 'node:fs'
import path from 'node:path'
import { parseAtelierConfig, resolveConfig, type ResolvedAtelierConfig } from './index'

/** Config file names, in lookup order. */
export const CONFIG_FILES = ['atelier.config.ts', 'atelier.config.mts', 'atelier.config.js', 'atelier.config.mjs'] as const

export function findAtelierConfig(root: string): string | null {
  for (const name of CONFIG_FILES) {
    const file = path.join(root, name)
    if (existsSync(file)) return file
  }
  return null
}

/**
 * Load, validate and resolve the project's `atelier.config.*`.
 *
 * The file is executed with Vite's module runner, which transpiles TypeScript
 * on the fly and treats the file as ESM regardless of the host package's
 * `"type"`. That avoids the CommonJS warnings of Vite's bundled config loader
 * and needs no TypeScript loader at runtime.
 */
export async function loadAtelierConfig(root: string): Promise<{ config: ResolvedAtelierConfig; file: string | null; dependencies: string[] }> {
  const file = findAtelierConfig(root)
  if (!file) return { config: resolveConfig(undefined, root), file: null, dependencies: [] }
  const { runnerImport } = await import('vite')
  let loaded: { module: { default?: unknown }; dependencies: string[] }
  try {
    loaded = await runnerImport<{ default?: unknown }>(file, {
      root,
      configFile: false,
      logLevel: 'error',
      server: { watch: null, ws: false },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Could not load ${path.basename(file)}: ${message}`)
  }
  const exported = loaded.module.default
  const value = typeof exported === 'function' ? await (exported as () => unknown)() : exported
  return {
    config: resolveConfig(parseAtelierConfig(value, path.basename(file)), root),
    file,
    dependencies: loaded.dependencies,
  }
}
