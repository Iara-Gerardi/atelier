import { builtinModules } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'

const SCRIPT = /\.(?:[cm]?[jt]sx?)$/i
const builtins = new Set(builtinModules)

function packageName(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function packageInstalled(root: string, name: string): boolean {
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'node_modules', name, 'package.json'))) return true
    if (path.dirname(dir) === dir) return false
  }
}

/**
 * Explain why an import that TypeScript could not resolve will also fail in
 * the preview, or return null when it is fine (an existing asset, a virtual
 * module, a Node built-in or an installed package without types).
 */
export function unresolvedImportProblem(root: string, importer: string, specifier: string, aliases: Record<string, string>): string | null {
  const clean = specifier.replace(/[?#].*$/, '')
  if (/^[\w-]+:/.test(clean) || builtins.has(clean)) return null
  const alias = Object.keys(aliases).sort((a, b) => b.length - a.length).find(prefix => clean === prefix || clean.startsWith(prefix + '/'))
  const target = clean.startsWith('.') ? path.resolve(path.dirname(importer), clean)
    : clean.startsWith('/') ? path.join(root, clean)
      : alias ? path.join(aliases[alias], clean.slice(alias.length))
        : null
  if (target) {
    // Assets (CSS, images, JSON, …) are not TypeScript modules: check the file itself.
    if (path.extname(target) && !SCRIPT.test(target) && existsSync(target)) return null
    return `Cannot resolve "${specifier}". The preview will fail to load this module.`
  }
  const name = packageName(clean)
  if (packageInstalled(root, name)) return null
  return `Package "${name}" (imported as "${specifier}") is not installed.`
}
