import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_NAME = '@iaragerardi/atelier'

let cached: { root: string; version: string } | undefined

function locate() {
  if (cached) return cached
  // Works from the sources (repo) and from the bundled `dist/` chunks alike.
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (;;) {
    const manifest = path.join(dir, 'package.json')
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version?: string }
      if (pkg.name === PACKAGE_NAME) return (cached = { root: dir, version: pkg.version ?? '0.0.0' })
    }
    const parent = path.dirname(dir)
    if (parent === dir) throw new Error(`Could not locate the ${PACKAGE_NAME} package root from ${fileURLToPath(import.meta.url)}`)
    dir = parent
  }
}

/** Absolute path of the Atelier package (repo checkout or `node_modules/@iaragerardi/atelier`). */
export function packageRoot(): string {
  return locate().root
}

/** Version from Atelier's own package.json. */
export function packageVersion(): string {
  return locate().version
}
