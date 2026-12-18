import path from 'node:path'
import { packageRoot } from '../../ai/tools/package'

declare const __ATELIER_DIST__: boolean | undefined

/**
 * Vite config used by `preview` and `coverage`: the compiled
 * `dist/vite.config.js` (loaded natively) in an installed package, the
 * TypeScript source in a checkout.
 */
export function atelierViteConfig(): { configFile: string; configLoader: 'native' | 'bundle' } {
  if (typeof __ATELIER_DIST__ !== 'undefined' && __ATELIER_DIST__) {
    return { configFile: path.join(packageRoot(), 'dist/vite.config.js'), configLoader: 'native' }
  }
  return { configFile: path.join(packageRoot(), 'vite.atelier.config.ts'), configLoader: 'bundle' }
}
