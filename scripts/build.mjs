#!/usr/bin/env node
// Build the publishable package into dist/:
//   dist/cli.js, dist/vite.config.js, dist/chunks/*  compiled ESM for Node (the CLI, all commands,
//                                                   the preview's Vite config). No TypeScript at runtime.
//   dist/config.{js,d.ts}                            `@iaragerardi/atelier/config`
//   dist/types.{js,d.ts}                             `@iaragerardi/atelier/types` (types only)
//   dist/scene.{js,d.ts}                             `@iaragerardi/atelier/scene` (aliased to the
//                                                   workbench's own module inside the preview)
//   dist/workbench/**.css                            workbench styles compiled with Tailwind, so the
//                                                   host needs no Tailwind and no PostCSS setup.
//   dist/placeholders/*                              bundled placeholder media that `atelier init` copies
//                                                   into atelier/placeholders/ for synthetic media props.
// The workbench UI itself (.atelier/*.tsx) ships as source: the host's Vite compiles it.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinModules } from 'node:module'
import { build } from 'rolldown'
import { dts } from 'rolldown-plugin-dts'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const at = file => path.join(root, file)

/**
 * Public entries: `exports` subpath → source. Keep in sync with package.json
 * `exports`. `types` is declaration-only; `scene` is reserved for the public
 * scene action runtime (C15) and must stay the module the workbench imports.
 */
export const PUBLIC_ENTRIES = {
  config: '.atelier/config/define.ts',
  types: '.atelier/registry/types.ts',
  scene: '.atelier/SceneActionContext.tsx',
}

/** Folders of the repo's example app inside .atelier/ that are not part of the workbench. */
const EXAMPLE_DIRS = new Set(['config', 'frames', 'mocks', 'scenes', 'plans', 'states', 'generated', 'coverage'])

const builtins = new Set([...builtinModules, ...builtinModules.map(name => `node:${name}`)])
const external = id => builtins.has(id) || (!id.startsWith('.') && !path.isAbsolute(id) && !id.startsWith('\0'))

const started = Date.now()
rmSync(dist, { recursive: true, force: true })

// 1. Node code: CLI + commands + Vite config, with shared chunks. Every package stays external
//    (resolved from the install site), optional peers are imported lazily by the code itself.
await build({
  cwd: root,
  input: {
    cli: at('scripts/cli.ts'),
    'vite.config': at('vite.atelier.config.ts'),
  },
  platform: 'node',
  external,
  tsconfig: at('tsconfig.json'),
  transform: { define: { __ATELIER_DIST__: 'true' } },
  logLevel: 'warn',
  output: {
    dir: dist,
    format: 'esm',
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
    sourcemap: false,
  },
})

// 2. Public runtime entries (browser/Node neutral, React external).
await build({
  cwd: root,
  input: { config: at(PUBLIC_ENTRIES.config), scene: at(PUBLIC_ENTRIES.scene) },
  platform: 'neutral',
  external,
  transform: { jsx: 'react-jsx' },
  logLevel: 'warn',
  output: { dir: dist, format: 'esm', entryFileNames: '[name].js', chunkFileNames: 'chunks/public-[name]-[hash].js' },
})
await writeFile(path.join(dist, 'types.js'), '// Types only: see types.d.ts.\nexport {}\n')

// 3. Self-contained declaration files for the public entries, one build each so no
//    declaration chunk is shared between entries.
for (const [name, file] of Object.entries(PUBLIC_ENTRIES)) {
  await build({
    cwd: root,
    input: { [name]: at(file) },
    platform: 'neutral',
    external,
    plugins: [dts({ tsconfig: at('tsconfig.build.json'), dtsOnly: true })],
    logLevel: 'warn',
    output: { dir: dist, format: 'esm', entryFileNames: '[name].js' },
  })
}
for (const name of Object.keys(PUBLIC_ENTRIES)) {
  const file = path.join(dist, `${name}.d.ts`)
  if (!existsSync(file)) throw new Error(`Declaration build did not produce ${file}`)
  const text = readFileSync(file, 'utf8')
  // The host type-checks these files: no Atelier internals, no Node APIs.
  const leaks = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map(match => match[1]).filter(spec => spec.startsWith('.') || spec.startsWith('node:') || builtins.has(spec))
  if (leaks.length) throw new Error(`dist/${name}.d.ts must be self-contained but imports ${leaks.join(', ')}`)
}

// 4. Workbench stylesheets, compiled with Tailwind.
const workbench = at('.atelier')
const cssFiles = []
const walk = dir => {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    if (statSync(file).isDirectory()) {
      if (dir === workbench && EXAMPLE_DIRS.has(name)) continue
      walk(file)
    } else if (name.endsWith('.css')) cssFiles.push(file)
  }
}
walk(workbench)
for (const file of cssFiles) {
  const result = await postcss([tailwind({ base: workbench, optimize: { minify: false } })]).process(readFileSync(file, 'utf8'), { from: file })
  const target = path.join(dist, 'workbench', path.relative(workbench, file))
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, result.css)
}

await cp(at('ai/tools/project-init/placeholders'), path.join(dist, 'placeholders'), { recursive: true })

process.stderr.write(`Built dist/ in ${Date.now() - started} ms (${cssFiles.length} stylesheet(s)).\n`)
