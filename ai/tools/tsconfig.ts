import path from 'node:path'
import ts from 'typescript'

export interface HostTsconfig {
  /** Absolute path of the project's tsconfig.json, or null when there is none. */
  file: string | null
  /** Parsed compiler options, `extends` chains included. */
  options: ts.CompilerOptions
  /**
   * Directory aliases derived from `compilerOptions.paths` wildcard entries
   * (`"~/*": ["./src/*"]` → `{ '~': '<root>/src' }`), first target wins.
   */
  aliases: Record<string, string>
}

const cache = new Map<string, { key: string; value: HostTsconfig }>()

/**
 * Read the host project's tsconfig the way TypeScript does. This is the single
 * source for import aliases: the preview's Vite resolver and the project scan
 * both use it, so they cannot disagree about what an import points at.
 */
export function readHostTsconfig(root: string): HostTsconfig {
  const file = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json') ?? null
  if (!file) return { file: null, options: {}, aliases: {} }
  const text = ts.sys.readFile(file) ?? ''
  const cached = cache.get(file)
  if (cached?.key === text) return cached.value
  const json = ts.readConfigFile(file, ts.sys.readFile)
  if (json.error) throw new Error(`Could not read ${file}: ${ts.flattenDiagnosticMessageText(json.error.messageText, '\n')}`)
  const parsed = ts.parseJsonConfigFileContent(json.config, ts.sys, path.dirname(file), undefined, file)
  const options = parsed.options
  const base = (options as { pathsBasePath?: string }).pathsBasePath ?? options.baseUrl ?? path.dirname(file)
  const aliases: Record<string, string> = {}
  for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
    const target = targets[0]
    if (!pattern.endsWith('/*') || !target?.endsWith('*')) continue
    const prefix = pattern.slice(0, -2)
    if (!prefix || prefix.includes('*')) continue
    aliases[prefix] = path.resolve(base, target.slice(0, -1).replace(/\/$/, '') || '.')
  }
  const value = { file, options, aliases }
  cache.set(file, { key: text, value })
  return value
}

/**
 * Resolve a non-relative import with the host's TypeScript module resolution
 * (`paths`, `baseUrl`, multiple targets). Returns a project source file, or
 * undefined for packages and declaration files.
 */
export function createTsconfigResolver(root: string): (specifier: string, importer: string) => string | undefined {
  const resolutionCache = new Map<string, string | undefined>()
  return (specifier, importer) => {
    const { options } = readHostTsconfig(root)
    if (!options.paths && !options.baseUrl) return undefined
    const key = `${specifier}\0${path.dirname(importer)}`
    if (resolutionCache.has(key)) return resolutionCache.get(key)
    const resolved = ts.resolveModuleName(specifier, importer, { ...options, allowJs: true }, ts.sys).resolvedModule
    const file = resolved && !resolved.isExternalLibraryImport && !resolved.resolvedFileName.endsWith('.d.ts')
      ? path.resolve(resolved.resolvedFileName)
      : undefined
    resolutionCache.set(key, file)
    return file
  }
}
