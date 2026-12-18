import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import { packageRoot } from '../../ai/tools/package'

const WORKBENCH = path.join(packageRoot(), '.atelier')
let root: string
let server: ViteDevServer
let previousRoot: string | undefined

function put(file: string, text: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

beforeAll(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'atelier-preview-config-'))
  put('package.json', JSON.stringify({ name: 'host', private: true, dependencies: { next: '15', react: '19' } }))
  put('tsconfig.json', JSON.stringify({ compilerOptions: { jsx: 'preserve', moduleResolution: 'bundler', baseUrl: '.', paths: { '~/*': ['./src/*'] } } }))
  put('src/components/Card.tsx', 'export function Card() { return null }')
  put('src/lib/format.ts', 'export const format = (value: string) => value')
  put('src/lib/money.ts', 'export const money = (value: number) => String(value)')
  put('src/atelier/mocks/lib/money.ts', "import { money as real } from '../../../lib/money'\nexport const money = (value: number) => real(value) + ' EUR'\n")
  put('src/atelier/variants.ts', "export const variantAxes = { locale: { label: 'Locale', description: '', default: 'en', values: [{ value: 'en', label: 'English', description: '' }] } } as const\n")
  previousRoot = process.env.ATELIER_ROOT
  process.env.ATELIER_ROOT = root
  server = await createServer({
    configFile: path.join(packageRoot(), 'vite.atelier.config.ts'),
    root,
    logLevel: 'silent',
    server: { port: 0, host: '127.0.0.1', open: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  await server.listen()
}, 60_000)

afterAll(async () => {
  await server?.close()
  if (previousRoot === undefined) delete process.env.ATELIER_ROOT
  else process.env.ATELIER_ROOT = previousRoot
  rmSync(root, { recursive: true, force: true })
})

describe('preview Vite config', () => {
  it('a mirrored mock replaces the module everywhere except inside the mock, which can wrap the real one', async () => {
    const mock = path.join(root, 'src/atelier/mocks/lib/money.ts')
    const real = path.join(root, 'src/lib/money.ts')
    const card = path.join(root, 'src/components/Card.tsx')
    expect((await server.pluginContainer.resolveId('~/lib/money', card))?.id).toBe(mock)
    expect((await server.pluginContainer.resolveId('../lib/money', card))?.id).toBe(mock)
    expect((await server.pluginContainer.resolveId('../../../lib/money', mock))?.id).toBe(real)
    const code = (await server.transformRequest('/@fs/' + mock.replaceAll('\\', '/')))?.code ?? ''
    expect(code).toContain('/src/lib/money.ts')
  })

  it("resolves the workbench's ./variants to the project's atelier/variants.ts (C2)", async () => {
    const importer = path.join(WORKBENCH, 'VariantBar.tsx')
    const resolved = await server.pluginContainer.resolveId('./variants', importer)
    expect(resolved?.id).toBe('\0atelier:variants')
    const virtual = await server.pluginContainer.load('\0atelier:variants')
    const code = typeof virtual === 'string' ? virtual : virtual?.code
    expect(code).toContain(JSON.stringify(path.join(root, 'src/atelier/variants.ts').replaceAll('\\', '/')))
    // atelier:variants is the stable id for workbench code that wants the project's axes.
    expect((await server.pluginContainer.resolveId('atelier:variants', importer))?.id).toBe('\0atelier:variants')
  })

  it('transforms every workbench module that imports ./variants against the project file (C2)', async () => {
    const users = readdirSync(WORKBENCH).filter(file => /\.tsx?$/.test(file) && !file.includes('.test.') && /^import (?!type )[^;\n]*from ['"]\.\/variants['"]/m.test(readFileSync(path.join(WORKBENCH, file), 'utf8')))
    expect(users.length).toBeGreaterThan(0)
    for (const file of users) {
      const result = await server.transformRequest('/@fs/' + path.join(WORKBENCH, file).replaceAll('\\', '/'))
      expect(result?.code, file).toContain('atelier:variants')
    }
  })

  it('resolves host tsconfig paths and baseUrl imports (C5)', async () => {
    const importer = path.join(root, 'src/app/page.tsx')
    expect((await server.pluginContainer.resolveId('~/components/Card', importer))?.id).toBe(path.join(root, 'src/components/Card.tsx'))
    expect((await server.pluginContainer.resolveId('src/lib/format', importer))?.id).toBe(path.join(root, 'src/lib/format.ts'))
  })

  it('aliases the public scene entry to the workbench module instance (C15 reservation)', async () => {
    const resolved = await server.pluginContainer.resolveId('@iaragerardi/atelier/scene', path.join(root, 'src/atelier/frames/A.frame.tsx'))
    expect(resolved?.id).toBe(path.join(WORKBENCH, 'scene.ts'))
  })

  it('redirects / to the workbench page and stays on localhost (C14, C22)', async () => {
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('no address')
    expect(address.address).toBe('127.0.0.1')
    const response = await fetch(`http://127.0.0.1:${address.port}/?frame=Card`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/.atelier/index.html?frame=Card')
  })
})
