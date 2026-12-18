import { legacyFixtures } from './ai/tools/project-init/preview-plugin'
import { defineConfig, loadConfigFromFile, loadEnv, normalizePath, searchForWorkspaceRoot } from 'vite'
import { atelierDir, readPath } from './ai/tools/layout'
import ts from 'typescript'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/postcss'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import type { RegistryEntry } from './.atelier/registry/types'
import { buildAliases, parseAtelierConfig, resolveConfig, writeTsconfigPaths } from './.atelier/config'
import { renderCoveragePlugin } from './ai/tools/project-graph/coverage-plugin'
import { scanOnChangePlugin } from './ai/tools/project-graph/scan-plugin'

import { fileURLToPath } from 'node:url'
const configDir = path.dirname(fileURLToPath(import.meta.url))
const WORKBENCH_DIR = existsSync(path.join(configDir, '.atelier/index.html'))
  ? path.join(configDir, '.atelier')
  : path.resolve(configDir, '../../.atelier')
const SHIMS_DIR = path.join(WORKBENCH_DIR, 'shims')
const PREVIEW_URL = '/.atelier/index.html'
const PREVIEW_FILE = path.join(WORKBENCH_DIR, 'index.html')
const STYLES_ALIAS = 'atelier:styles'

/**
 * Aliases for the built-in Next.js module shims. Only registered when
 * `nextShims` is enabled. Each maps the bare module specifier to a shim file
 * so client components importing them render in the Vite preview.
 */
function shimAliases() {
  return [
    { find: 'atelier:font', replacement: path.join(SHIMS_DIR, 'next-font.ts') },
    { find: /^next\/navigation$/, replacement: path.join(SHIMS_DIR, 'next-navigation.tsx') },
    { find: /^next\/link$/, replacement: path.join(SHIMS_DIR, 'next-link.tsx') },
    { find: /^next\/image$/, replacement: path.join(SHIMS_DIR, 'next-image.tsx') },
    { find: /^next\/headers$/, replacement: path.join(SHIMS_DIR, 'next-headers.ts') },
    { find: /^next\/cache$/, replacement: path.join(SHIMS_DIR, 'next-cache.ts') },
    { find: /^next-intl\/server$/, replacement: path.join(SHIMS_DIR, 'next-intl-server.ts') },
    { find: /^server-only$/, replacement: path.join(SHIMS_DIR, 'server-only.ts') },
  ]
}

/**
 * Expose `process.env.<PREFIX>*` (from `.env` / `.env.local`) and
 * `process.env.NODE_ENV` to the preview so modules that read
 * `process.env.NEXT_PUBLIC_*` (e.g. a zod-validated `env.ts`) don't crash
 * under Vite, which normally only populates `import.meta.env`.
 */
function envDefine(
  mode: string,
  root: string,
  prefixes: string[],
): Record<string, string> {
  const define: Record<string, string> = {
    'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development'),
  }
  for (const prefix of prefixes) {
    const env = loadEnv(mode, root, prefix)
    for (const [key, value] of Object.entries(env)) {
      define[`process.env.${key}`] = JSON.stringify(value)
    }
  }
  return define
}

/**
 * Keep `.atelier/tsconfig.json` `paths` in sync with the mirrored mocks on
 * every preview start, so `tsc` resolves imports exactly like the preview.
 */
function tsconfigSyncPlugin(atelier: ReturnType<typeof resolveConfig>): Plugin {
  return {
    name: 'atelier-tsconfig-sync',
    configResolved() {
      try {
        writeTsconfigPaths(atelier, readPath(atelier.root, 'tsconfig.json'))
      } catch (err) {
        console.warn('[atelier] could not sync tsconfig paths:', err)
      }
    },
  }
}

// Next replaces font imports at compile time. In Vite, use the installed
// font family when available and keep the browser fallback otherwise.
function nextFontsPlugin(): Plugin {
  return {
    name: 'atelier-next-fonts',
    enforce: 'pre',
    transform(code, id) {
      if (!code.includes('next/font/google') || !/\.[jt]sx?$/.test(id)) return
      const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true)
      let output = code
      for (const statement of [...source.statements].reverse()) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
          || statement.moduleSpecifier.text !== 'next/font/google') continue
        const bindings = statement.importClause?.namedBindings
        if (!bindings || !ts.isNamedImports(bindings) || statement.importClause?.isTypeOnly) continue
        const declarations = bindings.elements.filter(item => !item.isTypeOnly).map(item => {
          const font = (item.propertyName ?? item.name).text
          return 'const ' + item.name.text + ' = __atelierPreviewFont(' + JSON.stringify(font) + ');'
        })
        output = output.slice(0, statement.getStart()) + declarations.join('\n') + output.slice(statement.end)
      }
      if (output !== code) output = "import { previewFont as __atelierPreviewFont } from 'atelier:font';\n" + output
      return output === code ? undefined : { code: output, map: null }
    },
  }
}

function workbenchPlugin(installed: boolean, globalCss: string | null): Plugin {
  return {
    name: 'atelier-workbench',
    // Must run before Vite's resolver, or `./variants` resolves to the
    // workbench's empty fallback instead of the project's registry.
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === './variants' && importer?.startsWith(normalizePath(WORKBENCH_DIR))) {
        const registry = readPath(process.cwd(), 'variants.ts')
        if (existsSync(registry) && registry !== path.join(WORKBENCH_DIR, 'variants.ts')) return '\0atelier:variants'
      }
      if (id === STYLES_ALIAS && !globalCss) return '\0' + STYLES_ALIAS
    },
    load(id) {
      if (id === '\0atelier:variants') {
        const registry = normalizePath(readPath(process.cwd(), 'variants.ts'))
        return [
          'import { variantAxes } from ' + JSON.stringify(registry),
          'export { variantAxes }',
          'export const defaultVariants = Object.fromEntries(Object.entries(variantAxes).map(([key, axis]) => [key, axis.default]))',
          'export const describeValue = (key, value) => variantAxes[key]?.values.find(entry => entry.value === value)',
        ].join('\n')
      }
      if (id === '\0' + STYLES_ALIAS) return 'export {}'
    },
    configureServer(server) {
      if (installed) {
        const html = readFileSync(PREVIEW_FILE, 'utf8')
        server.middlewares.use(async (req, res, next) => {
          const url = req.url ?? ''
          if (url.split('?')[0] !== PREVIEW_URL) return next()
          try {
            const page = await server.transformIndexHtml(PREVIEW_URL, html, url)
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(page)
          } catch (error) {
            next(error)
          }
        })
      }
      server.middlewares.use('/api/registry', async (_req, res) => {
        try {
          const mod = await server.ssrLoadModule('/@fs/' + normalizePath(path.join(WORKBENCH_DIR, 'registry/index.ts')))
          const entries: RegistryEntry[] = mod.registry
          const payload = entries.map((entry) => ({
            name: entry.name,
            category: entry.category,
            tags: entry.tags ?? [],
            states: Object.fromEntries(
              Object.entries(entry.states).map(([key, state]) => [
                key,
                { description: state.description ?? null },
              ])
            ),
          }))
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(payload))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })
    },
  }
}

export default defineConfig(async (env) => {
  const root = process.cwd()
  const installed = path.join(root, '.atelier') !== WORKBENCH_DIR
  const configPath = path.join(root, 'atelier.config.ts')
  // loadConfigFromFile types its result as a Vite config; validate it as an Atelier config instead.
  const loaded = existsSync(configPath) ? await loadConfigFromFile(env, configPath, root) : null
  const atelier = resolveConfig(loaded ? parseAtelierConfig(loaded.config, configPath) : undefined, root)

  return {
    root,
    plugins: [
      atelier.nextShims && nextFontsPlugin(),
      legacyFixtures(root), renderCoveragePlugin(root), scanOnChangePlugin(root, atelier.scanOnChange), react(),
      tsconfigSyncPlugin(atelier), workbenchPlugin(installed, atelier.globalCss),
    ],
    css: {
      postcss: {
        plugins: [tailwindcss],
      },
    },
    define: envDefine(env.mode, root, atelier.envPrefixes),
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: [
        { find: '/.atelier/main.tsx', replacement: path.join(WORKBENCH_DIR, 'main.tsx') },
        { find: 'atelier:project', replacement: atelierDir(root) },
        { find: 'atelier:oldframes', replacement: path.join(root, '.atelier/frames') },
        { find: 'atelier:oldscenes', replacement: path.join(root, '.atelier/scenes') },
        { find: 'atelier:frames', replacement: atelier.framesDir },
        { find: 'atelier:scenes', replacement: path.join(atelierDir(root), 'scenes') },
        ...(atelier.globalCss ? [{ find: STYLES_ALIAS, replacement: atelier.globalCss }] : []),
        ...(atelier.nextShims ? shimAliases() : []),
        ...buildAliases(atelier),
      ],
    },
    build: {
      rollupOptions: {
        input: PREVIEW_FILE,
      },
    },
    server: {
      port: atelier.port,
      open: PREVIEW_URL,
      fs: { allow: [searchForWorkspaceRoot(root), WORKBENCH_DIR] },
    },
  }
})
