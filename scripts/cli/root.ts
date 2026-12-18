import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const APP_PACKAGES = ['next', 'react']

function readManifest(file: string): Record<string, Record<string, string> | undefined> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Find the project root for a command started in `cwd`: the nearest
 * package.json that depends on Next.js or React, else the nearest
 * package.json, else `cwd` itself. Running `npx atelier scan` from
 * `components/` therefore works on the whole app instead of creating a stray
 * `components/atelier/`.
 */
export function findProjectRoot(cwd: string): string {
  let nearest: string | undefined
  let dir = path.resolve(cwd)
  for (;;) {
    const file = path.join(dir, 'package.json')
    if (existsSync(file)) {
      nearest ??= dir
      const manifest = readManifest(file)
      const deps = { ...manifest?.dependencies, ...manifest?.devDependencies, ...manifest?.peerDependencies }
      if (APP_PACKAGES.some(name => name in deps)) return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) return nearest ?? path.resolve(cwd)
    dir = parent
  }
}
