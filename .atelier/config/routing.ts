import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** App routing facts the scene matcher needs (A10). */
export interface AppRouting {
  basePath: string
  locales: string[]
}

const NEXT_CONFIGS = ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs', 'next.config.mts']

/**
 * Read `basePath` and `i18n.locales` from the project's `next.config.*`
 * without evaluating it: only string literals are understood. Anything
 * computed is ignored; set `basePath` / `locales` in `atelier.config.ts`
 * instead.
 */
export function readNextRouting(root: string): Partial<AppRouting> {
  const file = NEXT_CONFIGS.map((name) => path.join(root, name)).find((candidate) => existsSync(candidate))
  if (!file) return {}
  const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1')
  const found: Partial<AppRouting> = {}
  const basePath = /\bbasePath\s*:\s*(['"`])([^'"`$]*)\1/.exec(source)
  if (basePath) found.basePath = basePath[2]
  const locales = /\blocales\s*:\s*\[([^\]]*)\]/.exec(source)
  if (locales) {
    const values = [...locales[1].matchAll(/(['"`])([^'"`$]+)\1/g)].map((match) => match[2])
    if (values.length) found.locales = values
  }
  return found
}

/** Config values win over what `next.config.*` declares. */
export function resolveRouting(root: string, config: { basePath?: string; locales?: string[] }): AppRouting {
  const next = readNextRouting(root)
  return {
    basePath: (config.basePath ?? next.basePath ?? '').replace(/\/+$/, ''),
    locales: config.locales ?? next.locales ?? [],
  }
}
