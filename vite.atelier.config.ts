import { defineConfig, loadEnv, normalizePath, searchForWorkspaceRoot } from 'vite'
import { atelierDir, readPath } from './ai/tools/layout'
import ts from 'typescript'
import react from '@vitejs/plugin-react'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import type { RegistryEntry } from './.atelier/registry/types'
import { buildAliases, resolveConfig, writeTsconfigPaths } from './.atelier/config'
import { loadAtelierConfig } from './.atelier/config/load'
import { frameVersionsPlugin } from './.atelier/config/frame-versions'
import { renderCoveragePlugin } from './ai/tools/project-graph/coverage-plugin'
import { scanOnChangePlugin } from './ai/tools/project-graph/scan-plugin'
import { createTsconfigResolver } from './ai/tools/tsconfig'
import { packageRoot } from './ai/tools/package'

/** Package root: the repo in development, `node_modules/@iaragerardi/atelier` when installed. */
const PACKAGE_DIR = packageRoot()
const WORKBENCH_DIR = path.join(PACKAGE_DIR, '.atelier')
/** Workbench stylesheets compiled at pack time (Tailwind is not a runtime dependency). */
const PREBUILT_CSS_DIR = path.join(PACKAGE_DIR, 'dist/workbench')
const SHIMS_DIR = path.join(WORKBENCH_DIR, 'shims')
export const PREVIEW_URL = '/.atelier/index.html'
const PREVIEW_FILE = path.join(WORKBENCH_DIR, 'index.html')
const STYLES_ALIAS = 'atelier:styles'
const VARIANTS_ID = 'atelier:variants'
/** Public scene runtime (`@iaragerardi/atelier/scene`), always the workbench's own module instance. */
const SCENE_ENTRY = path.join(WORKBENCH_DIR, 'SceneActionContext.tsx')

/** Project root: set by the CLI (`--root` or the nearest package.json), else the working directory. */
function projectRoot(): string {
  return path.resolve(process.env.ATELIER_ROOT || process.cwd())
}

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

function stripQuery(id: string): string {
  return id.replace(/[?#].*$/, '')
}

function isInside(file: string, dir: string): boolean {
  const relative = path.relative(dir, file)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * Serves the workbench and wires it to the project:
 * - `./variants` imported by workbench files (and the `atelier:variants` id)
 *   resolve to the project's `atelier/variants.ts` when it exists. `enforce:
 *   'pre'` is required: otherwise Vite's own resolver answers the relative
 *   import with the package's file first.
 * - Workbench stylesheets resolve to the prebuilt copies in `dist/workbench`
 *   when installed, so the chrome never depends on the host's CSS pipeline.
 * - `/` redirects to the workbench page, so the URL Vite prints works.
 */
export function workbenchPlugin(root: string, installed: boolean, globalCss: string | null): Plugin {
  const workbench = normalizePath(WORKBENCH_DIR)
  const projectVariants = () => {
    const registry = readPath(root, 'variants.ts')
    return existsSync(registry) && path.resolve(registry) !== path.join(WORKBENCH_DIR, 'variants.ts') ? registry : null
  }
  return {
    name: 'atelier-workbench',
    enforce: 'pre',
    resolveId(id, importer) {
      const from = importer ? stripQuery(importer) : undefined
      if (id === VARIANTS_ID || (id === './variants' && from?.startsWith(workbench + '/'))) {
        if (projectVariants()) return '\0' + VARIANTS_ID
        if (id === VARIANTS_ID) return path.join(WORKBENCH_DIR, 'variants.ts')
      }
      if (id === STYLES_ALIAS && !globalCss) return '\0' + STYLES_ALIAS
      if (installed && from?.startsWith(workbench + '/') && /\.css(?:$|\?)/.test(id) && (id.startsWith('.') || id.startsWith('/'))) {
        const absolute = id.startsWith('/') ? path.resolve(stripQuery(id)) : path.resolve(path.dirname(from), stripQuery(id))
        if (isInside(absolute, WORKBENCH_DIR)) {
          const prebuilt = path.join(PREBUILT_CSS_DIR, path.relative(WORKBENCH_DIR, absolute))
          if (existsSync(prebuilt)) return prebuilt
        }
      }
    },
    load(id) {
      if (id === '\0' + VARIANTS_ID) {
        const registry = normalizePath(projectVariants() ?? path.join(WORKBENCH_DIR, 'variants.ts'))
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
      // The workbench is the only page: send `/` (the URL Vite prints) there.
      server.middlewares.use((req, res, next) => {
        const [pathname, query] = (req.url ?? '').split('?')
        if (pathname !== '/' && pathname !== '/index.html') return next()
        res.statusCode = 302
        res.setHeader('Location', PREVIEW_URL + (query ? '?' + query : ''))
        res.end()
      })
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

/**
 * Restart the dev server when `atelier.config.*` (or a file it imports) changes,
 * so edits such as a new port or alias apply without a manual restart.
 */
function configWatchPlugin(files: string[]): Plugin {
  const watched = new Set(files.map(file => path.resolve(file)))
  return {
    name: 'atelier-config-watch',
    apply: 'serve',
    configureServer(server) {
      if (!watched.size) return
      server.watcher.add([...watched])
      let restarting = false
      const onChange = (file: string) => {
        if (restarting || !watched.has(path.resolve(file))) return
        restarting = true
        server.config.logger.info('[atelier] atelier.config changed, restarting the preview', { timestamp: true })
        void server.restart().catch(error => server.config.logger.error(`[atelier] restart failed: ${String(error)}`))
      }
      server.watcher.on('change', onChange)
      server.watcher.on('unlink', onChange)
    },
  }
}

/**
 * Fallback resolver for imports the host's tsconfig can resolve but plain
 * aliases cannot (`baseUrl` imports, multiple `paths` targets, exact entries).
 * Runs after Vite's own resolver, so it only sees otherwise-unresolvable ids.
 */
function tsconfigPathsPlugin(root: string): Plugin {
  const resolve = createTsconfigResolver(root)
  return {
    name: 'atelier-tsconfig-paths',
    resolveId(id, importer) {
      if (!importer || id.startsWith('.') || id.startsWith('/') || id.startsWith('\0') || /^[\w-]+:/.test(id)) return
      const from = stripQuery(importer)
      if (from.includes('/node_modules/') || !path.isAbsolute(from)) return
      return resolve(id, from)
    },
  }
}

export default defineConfig(async (env) => {
  const root = projectRoot()
  const installed = path.resolve(root, '.atelier') !== WORKBENCH_DIR
  const { config: atelier, file: configFile, dependencies } = await loadAtelierConfig(root)
  // Scanning before `atelier init` would create atelier/generated/* in a project that has not opted in.
  const scanOnChange = atelier.scanOnChange && existsSync(atelierDir(root))

  return {
    root,
    plugins: [
      atelier.nextShims && nextFontsPlugin(),
      workbenchPlugin(root, installed, atelier.globalCss),
      renderCoveragePlugin(root), scanOnChangePlugin(root, scanOnChange), react(),
      tsconfigSyncPlugin(atelier), configWatchPlugin(configFile ? [configFile, ...dependencies.filter(dep => !dep.includes('/node_modules/'))] : []),
      tsconfigPathsPlugin(root),
      frameVersionsPlugin(root, WORKBENCH_DIR),
    ],
    // CSS: the host's own PostCSS config (e.g. Tailwind) applies to its styles.
    define: {
      ...envDefine(env.mode, root, atelier.envPrefixes),
      // Scene href matching (A10): the app's basePath and locale prefixes.
      __ATELIER_ROUTING__: JSON.stringify(atelier.routing),
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: [
        { find: '/.atelier/main.tsx', replacement: path.join(WORKBENCH_DIR, 'main.tsx') },
        { find: /^@iaragerardi\/atelier\/scene$/, replacement: SCENE_ENTRY },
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
    optimizeDeps: {
      exclude: ['@iaragerardi/atelier'],
    },
    build: {
      rollupOptions: {
        input: PREVIEW_FILE,
      },
    },
    server: {
      // Localhost only unless the user passes --host explicitly.
      port: atelier.port,
      fs: { allow: [searchForWorkspaceRoot(root), WORKBENCH_DIR] },
    },
  }
})
