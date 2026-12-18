/**
 * Atelier configuration machinery.
 *
 * This module is **Node-only** (it touches `node:fs` / `node:path`) and is
 * consumed by the Vite config and the MCP server. Browser/runtime code must
 * never import from here — it would pull filesystem APIs into the bundle.
 *
 * The user-facing config lives at the project root in `atelier.config.ts` and
 * is authored with {@link defineAtelierConfig} (`./define.ts`, published as
 * `@iaragerardi/atelier/config`). Everything is optional: an empty config
 * resolves to defaults that follow the project (aliases from the host
 * tsconfig `paths`, frames under `<atelierDir>/frames`, mocks under
 * `<atelierDir>/mocks`, `<sourceDir>/app/globals.css`), where `atelierDir` is
 * `atelier/` or `src/atelier/`.
 */
import { atelierDir, readPath, sourceDir } from '../../ai/tools/layout'
import { readHostTsconfig } from '../../ai/tools/tsconfig'
import type { AtelierUserConfig } from './define'
import { resolveRouting, type AppRouting } from './routing'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

/** Fully-resolved config with absolute paths. Produced by {@link resolveConfig}. */
export interface ResolvedAtelierConfig {
  root: string
  alias: Record<string, string>
  mocksDir: string
  framesDir: string
  scanOnChange: boolean
  globalCss: string | null
  port: number
  nextShims: boolean
  envPrefixes: string[]
  /** Next.js basePath and locales used by scene href matching. */
  routing: AppRouting
}

/** A single mirrored mock discovered under the mocks directory. */
export interface MockEntry {
  /** Absolute path to the mock file. */
  absPath: string
  /**
   * Module specifier the mock mirrors, without extension and using posix
   * separators, e.g. `lib/api` or `components/ui/Button`.
   */
  modulePath: string
}

export { defineAtelierConfig } from './define'
export type { AtelierUserConfig } from './define'

const DEFAULTS = {
  scanOnChange: true,
  globalCss: 'app/globals.css',
  port: 5173,
  nextShims: true,
  envPrefixes: ['NEXT_PUBLIC_'],
} as const

const userConfigSchema = z.strictObject({
  alias: z.record(z.string(), z.string()).optional(),
  mocksDir: z.string().optional(),
  framesDir: z.string().optional(),
  scanOnChange: z.boolean().optional(),
  globalCss: z.union([z.string(), z.literal(false)]).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  nextShims: z.boolean().optional(),
  envPrefixes: z.array(z.string()).optional(),
  basePath: z.string().optional(),
  locales: z.array(z.string()).optional(),
})

/**
 * Validate the default export of `atelier.config.ts`. The file is loaded at
 * runtime, so its type annotation is not a guarantee: a typo such as
 * `frameDir` must fail loudly instead of being ignored.
 */
export function parseAtelierConfig(value: unknown, source = 'atelier.config.ts'): AtelierUserConfig {
  const result = userConfigSchema.safeParse(value ?? {})
  if (result.success) return result.data
  const issues = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n')
  throw new Error(`Invalid Atelier config in ${source}:\n${issues}`)
}

/**
 * Merge a user config with defaults and resolve every path to an absolute
 * location under `root`. Pure aside from the `globalCss` existence check.
 */
export function resolveConfig(
  userConfig: AtelierUserConfig | undefined,
  root: string,
): ResolvedAtelierConfig {
  const cfg = userConfig ?? {}
  // Aliases follow the host tsconfig `paths`; `alias` in atelier.config.ts adds
  // to or overrides them. `@` → source dir is only a fallback without either.
  const tsconfigAliases = readHostTsconfig(root).aliases
  const resolvedAlias: Record<string, string> = Object.keys(tsconfigAliases).length || cfg.alias
    ? { ...tsconfigAliases }
    : { '@': path.resolve(root, sourceDir(root) || '.') }
  for (const [prefix, target] of Object.entries(cfg.alias ?? {})) {
    resolvedAlias[prefix] = path.resolve(root, target)
  }

  const globalCssRel = cfg.globalCss ?? path.join(sourceDir(root), DEFAULTS.globalCss)
  let globalCss: string | null = null
  if (globalCssRel !== false) {
    const abs = path.resolve(root, globalCssRel)
    globalCss = existsSync(abs) ? abs : null
  }

  return {
    root,
    alias: resolvedAlias,
    mocksDir: cfg.mocksDir ? path.resolve(root, cfg.mocksDir) : readPath(root, 'mocks'),
    framesDir: cfg.framesDir ? path.resolve(root, cfg.framesDir) : path.join(atelierDir(root), 'frames'),
    scanOnChange: process.env.ATELIER_SCAN === '0' ? false : cfg.scanOnChange ?? DEFAULTS.scanOnChange,
    globalCss,
    port: cfg.port ?? DEFAULTS.port,
    nextShims: cfg.nextShims ?? DEFAULTS.nextShims,
    envPrefixes: cfg.envPrefixes ?? [...DEFAULTS.envPrefixes],
    routing: resolveRouting(root, cfg),
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Files under the mocks dir that are frames/scenes/types are not mirror mocks. */
function isMockFile(fileName: string): boolean {
  if (!/\.tsx?$/.test(fileName)) return false
  if (fileName.endsWith('.d.ts')) return false
  if (fileName.endsWith('.frame.tsx')) return false
  if (fileName.endsWith('.scene.tsx')) return false
  return true
}

/**
 * Recursively discover every mirrored mock under `mocksDir`. A mock at
 * `<mocksDir>/lib/api.ts` yields `{ modulePath: 'lib/api' }`, which intercepts
 * any import ending in `/lib/api` (`@/lib/api`, `../lib/api`, …).
 */
export function scanMocks(mocksDir: string): MockEntry[] {
  if (!existsSync(mocksDir)) return []
  const entries: MockEntry[] = []

  function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const abs = path.join(dir, name)
      if (statSync(abs).isDirectory()) {
        walk(abs)
        continue
      }
      if (!isMockFile(name)) continue
      const rel = path.relative(mocksDir, abs).replace(/\\/g, '/')
      const modulePath = rel.replace(/\.tsx?$/, '')
      entries.push({ absPath: abs, modulePath })
    }
  }

  walk(mocksDir)
  return entries
}

/**
 * Vite `resolve.alias` entries for the configured import prefixes (`@`, `~`, …).
 * Mirrored mocks are resolved by {@link mockResolver}, after these aliases.
 */
export function buildAliases(config: ResolvedAtelierConfig): Array<{ find: string; replacement: string }> {
  return Object.entries(config.alias).map(([prefix, target]) => ({ find: prefix, replacement: target }))
}

/**
 * Maps an import to its mirrored mock: a mock at `<mocksDir>/lib/api.ts`
 * replaces every import whose path ends in `/lib/api` (`@/lib/api` after the
 * prefix alias, `../lib/api`, …). The mock itself is the one importer that
 * gets the real module, so a mock can wrap what it replaces. Throws if two
 * mocks map to the same module path.
 */
export function mockResolver(config: ResolvedAtelierConfig): (id: string, importer: string | undefined) => string | undefined {
  const seen = new Map<string, string>()
  const mocks: { pattern: RegExp; absPath: string }[] = []
  for (const mock of scanMocks(config.mocksDir)) {
    const prior = seen.get(mock.modulePath)
    if (prior) {
      throw new Error(
        `[atelier] Two mocks map to "${mock.modulePath}":\n  ${prior}\n  ${mock.absPath}\n` +
          'Remove one — each source module can have at most one mock.',
      )
    }
    seen.set(mock.modulePath, mock.absPath)
    mocks.push({ pattern: new RegExp(`^.*/${escapeRegExp(mock.modulePath)}$`), absPath: mock.absPath })
  }
  const normal = (file: string) => path.normalize(file.replace(/[?#].*$/, ''))
  return (id, importer) => {
    const mock = mocks.find((entry) => entry.pattern.test(id.replace(/\\/g, '/')))
    if (!mock) return undefined
    if (importer && normal(importer) === normal(mock.absPath)) return undefined
    return mock.absPath
  }
}

function toRootRelative(root: string, abs: string): string {
  const rel = path.relative(root, abs).replace(/\\/g, '/')
  return rel === '' ? '.' : rel
}

/**
 * Compute the `compilerOptions.paths` map for `<atelier>/tsconfig.json` (whose
 * `baseUrl` is the project root) from the mirrored mocks and alias prefixes,
 * so type-checking resolves imports exactly as the Vite preview does.
 */
export function computeTsconfigPaths(config: ResolvedAtelierConfig): Record<string, string[]> {
  const mocks = scanMocks(config.mocksDir)
  const paths: Record<string, string[]> = {}
  const prefixes = Object.keys(config.alias)

  for (const mock of mocks) {
    const rel = `./${toRootRelative(config.root, mock.absPath)}`
    for (const prefix of prefixes) {
      paths[`${prefix}/${mock.modulePath}`] = [rel]
    }
  }

  for (const [prefix, target] of Object.entries(config.alias)) {
    const relTarget = toRootRelative(config.root, target)
    paths[`${prefix}/*`] = [relTarget === '.' ? './*' : `./${relTarget}/*`]
  }

  return paths
}

/**
 * Rewrite the alias entries of the given tsconfig's `paths` from the current
 * mocks, preserving everything else (including `paths` entries that are not
 * under an alias prefix, such as a package you map yourself). Returns `true`
 * if the file changed. No-ops when the file is missing.
 */
export function writeTsconfigPaths(config: ResolvedAtelierConfig, tsconfigPath: string): boolean {
  if (!existsSync(tsconfigPath)) return false
  const json = JSON.parse(readFileSync(tsconfigPath, 'utf8')) as {
    compilerOptions?: { paths?: Record<string, string[]> }
  }
  json.compilerOptions = json.compilerOptions ?? {}
  const computed = computeTsconfigPaths(config)
  const prefixes = Object.keys(config.alias)
  const managed = (key: string) => key in computed || prefixes.some((prefix) => key === `${prefix}/*` || key.startsWith(`${prefix}/`))
  const kept = Object.entries(json.compilerOptions.paths ?? {}).filter(([key]) => !managed(key))
  const next = { ...Object.fromEntries(kept), ...computed }
  if (JSON.stringify(json.compilerOptions.paths) === JSON.stringify(next)) return false
  json.compilerOptions.paths = next
  writeFileSync(tsconfigPath, `${JSON.stringify(json, null, 2)}\n`)
  return true
}
