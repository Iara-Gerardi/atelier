#!/usr/bin/env node
// Launcher for the `atelier` CLI. Installed packages run the compiled ESM in
// dist/. A source checkout (scripts/ present, not shipped in the tarball) runs
// the TypeScript sources through tsx, in this same process, so both paths
// execute identical ESM code. ATELIER_CLI=dist forces the compiled build.
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const source = fileURLToPath(new URL('../scripts/cli.ts', import.meta.url))
const dist = fileURLToPath(new URL('../dist/cli.js', import.meta.url))

if (existsSync(source) && process.env.ATELIER_CLI !== 'dist') {
  const { register } = await import('tsx/esm/api')
  register()
  await import(pathToFileURL(source).href)
} else if (existsSync(dist)) {
  await import(pathToFileURL(dist).href)
} else {
  console.error('atelier: the package is not built (dist/cli.js is missing). Run `npm run build` in the Atelier checkout.')
  process.exitCode = 1
}
