import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

function isMissing(error: unknown, specifier: string): boolean {
  const code = (error as { code?: string } | null)?.code
  if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') return false
  return String((error as Error).message).includes(`'${specifier}'`) || String((error as Error).message).includes(`"${specifier}"`)
}

/**
 * Import an optional peer dependency (`ai`, `playwright`,
 * `@modelcontextprotocol/sdk`, …) only when a feature needs it. The package
 * is looked up from Atelier first and then from the project root, so it works
 * with hoisted (npm) and isolated (pnpm) installs. A missing package becomes
 * an actionable error instead of a crash at startup.
 */
export async function loadOptional<T>(specifier: string, feature: string, root = process.cwd()): Promise<T> {
  try {
    return (await import(specifier)) as T
  } catch (error) {
    if (!isMissing(error, specifier)) throw error
  }
  try {
    const resolved = createRequire(path.join(root, 'package.json')).resolve(specifier)
    return (await import(pathToFileURL(resolved).href)) as T
  } catch (error) {
    if (!isMissing(error, specifier) && (error as { code?: string }).code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error
  }
  const pkg = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
  throw new OptionalDependencyError(pkg, feature)
}

export class OptionalDependencyError extends Error {
  constructor(readonly packageName: string, feature: string) {
    super(`${feature} needs the optional package "${packageName}". Install it in your project: npm install -D ${packageName}`)
    this.name = 'OptionalDependencyError'
  }
}
