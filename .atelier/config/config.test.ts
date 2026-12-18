import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseAtelierConfig, resolveConfig } from './index'
import { loadAtelierConfig } from './load'

describe('atelier config', () => {
  it('accepts an empty or partial config', () => {
    expect(parseAtelierConfig(undefined)).toEqual({})
    expect(parseAtelierConfig({ port: 6006, globalCss: false })).toEqual({ port: 6006, globalCss: false })
  })

  it('rejects unknown keys and wrong types with the offending path', () => {
    expect(() => parseAtelierConfig({ frameDir: 'x' })).toThrow(/frameDir|Unrecognized/)
    expect(() => parseAtelierConfig({ port: '5173' })).toThrow(/port/)
  })

  it('resolves defaults relative to the root', () => {
    const resolved = resolveConfig({}, '/repo')
    expect(resolved.framesDir).toBe('/repo/atelier/frames')
    expect(resolved.mocksDir).toBe('/repo/atelier/mocks')
    expect(resolved.port).toBe(5173)
  })
})

describe('aliases from the host tsconfig (C5)', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
  function project(tsconfig: object, extra: Record<string, string> = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'atelier-config-'))
    roots.push(root)
    writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify(tsconfig))
    for (const [file, text] of Object.entries(extra)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    return root
  }

  it('derives aliases from compilerOptions.paths, including extends chains', () => {
    const root = project({ extends: './tsconfig.base.json' }, {
      'tsconfig.base.json': JSON.stringify({ compilerOptions: { paths: { '~/*': ['./src/*'], '#ui/*': ['./src/components/ui/*'] } } }),
      'src/app/page.tsx': 'export default function Page() { return null }',
    })
    const resolved = resolveConfig({}, root)
    expect(resolved.alias).toEqual({ '~': path.join(root, 'src'), '#ui': path.join(root, 'src/components/ui') })
  })

  it('lets atelier.config alias add to or override tsconfig aliases', () => {
    const root = project({ compilerOptions: { paths: { '~/*': ['./src/*'] } } })
    expect(resolveConfig({ alias: { '~': 'lib', '@': '.' } }, root).alias).toEqual({ '~': path.join(root, 'lib'), '@': root })
  })

  it('falls back to @ → source dir without tsconfig paths', () => {
    const root = project({ compilerOptions: {} }, { 'src/app/page.tsx': '' })
    expect(resolveConfig({}, root).alias).toEqual({ '@': path.join(root, 'src') })
  })
})

describe('loading atelier.config.ts (C18)', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
  function project(config: string) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'atelier-config-load-'))
    roots.push(root)
    // A default Next.js app: no "type": "module", TypeScript config file.
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'host', private: true }))
    writeFileSync(path.join(root, 'atelier.config.ts'), config)
    return root
  }

  it('runs a TypeScript config as ESM in a CommonJS package', async () => {
    const root = project(`import { defineAtelierConfig } from ${JSON.stringify(path.resolve('.atelier/config/define.ts'))}\nconst port: number = 6123\nexport default defineAtelierConfig({ port, globalCss: false })\n`)
    const { config, file } = await loadAtelierConfig(root)
    expect(file).toBe(path.join(root, 'atelier.config.ts'))
    expect(config.port).toBe(6123)
    expect(config.globalCss).toBeNull()
  })

  it('rejects unknown keys with the file name', async () => {
    const root = project('export default { frameDir: "x" }\n')
    await expect(loadAtelierConfig(root)).rejects.toThrow(/atelier\.config\.ts[\s\S]*frameDir/)
  })
})

describe('app routing for scene matching (A10)', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
  it('reads literal basePath and i18n locales from next.config; the Atelier config wins', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'atelier-routing-'))
    roots.push(root)
    writeFileSync(path.join(root, 'next.config.ts'), `// basePath: '/commented'\nexport default { basePath: '/app/', i18n: { locales: ['en', "es"], defaultLocale: 'en' } }\n`)
    expect(resolveConfig({}, root).routing).toEqual({ basePath: '/app', locales: ['en', 'es'] })
    expect(resolveConfig({ basePath: '', locales: ['fr'] }, root).routing).toEqual({ basePath: '', locales: ['fr'] })
  })
  it('defaults to no basePath and no locales without next.config', () => {
    expect(resolveConfig({}, '/nonexistent-root').routing).toEqual({ basePath: '', locales: [] })
  })
})
