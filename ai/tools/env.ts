import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

/**
 * Project `.env*` files in Next.js precedence order (first match wins) for
 * development. `.env.local` is skipped when `NODE_ENV=test`, as Next does.
 */
function envFiles(root: string): string[] {
  const mode = process.env.NODE_ENV === 'test' ? 'test' : process.env.NODE_ENV === 'production' ? 'production' : 'development'
  return [
    `.env.${mode}.local`,
    ...(mode === 'test' ? [] : ['.env.local']),
    `.env.${mode}`,
    '.env',
  ].map(file => path.join(root, file))
}

/**
 * Read specific variables from the project's `.env*` files without touching
 * `process.env`. Values already present in `process.env` win, like in Next.js.
 * Only the requested keys are returned: Atelier never loads a project's whole
 * environment into its own process.
 */
export function readProjectEnv(root: string, keys: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {}
  const pending = new Set(keys)
  for (const key of keys) {
    const value = process.env[key]
    if (value !== undefined && value !== '') {
      result[key] = value
      pending.delete(key)
    }
  }
  for (const file of envFiles(root)) {
    if (!pending.size) break
    if (!existsSync(file)) continue
    let parsed: NodeJS.Dict<string>
    try {
      parsed = parseEnv(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    for (const key of [...pending]) {
      const value = parsed[key]
      if (value === undefined) continue
      result[key] = value
      pending.delete(key)
    }
  }
  return result
}

/**
 * Copy the requested keys from the project's `.env*` files into
 * `process.env` when they are not already set. SDKs such as `ai` read their
 * credentials from `process.env`, so the key variables have to live there.
 */
export function loadProjectEnvKeys(root: string, keys: readonly string[]): void {
  for (const [key, value] of Object.entries(readProjectEnv(root, keys))) {
    if (process.env[key] === undefined || process.env[key] === '') process.env[key] = value
  }
}
