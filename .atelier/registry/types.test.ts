/**
 * C4: the public types follow the project's own axes. Compiles two tiny
 * projects against `registry/types.ts` with the TypeScript compiler.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const TYPES = path.resolve(here, 'types.ts').replace(/\\/g, '/').replace(/\.ts$/, '')

function compile(files: Record<string, string>): string[] {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'atelier-types-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text.replaceAll('TYPES', TYPES))
  const program = ts.createProgram(Object.keys(files).map((name) => path.join(dir, name)), {
    strict: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, skipLibCheck: true,
    typeRoots: [path.resolve(here, '../../node_modules/@types')],
  })
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

const variants = `export const variantAxes = {
  locale: { label: 'Locale', description: '', default: 'en', values: [
    { value: 'en', label: 'English', description: '' }, { value: 'es', label: 'Spanish', description: '' }] },
} as const`

describe('public types are generic over project axes (C4)', () => {
  it('a registered project gets its own axis names and values', () => {
    const errors = compile({
      'variants.ts': variants,
      'atelier-env.d.ts': `import type { variantAxes } from './variants'
declare module 'TYPES' { interface Register { variants: typeof variantAxes } }`,
      'frame.ts': `/// <reference path="./atelier-env.d.ts" />
import type { ComponentState, FrameMeta, ProviderProps, SceneNode } from 'TYPES'
export const meta: FrameMeta<'locale'> = { name: 'X', category: 'C', variants: ['locale'] }
export const state: ComponentState<'locale'> = { render: ({ variants }) => (variants.locale === 'es' ? 'Hola' : 'Hello') }
// @ts-expect-error unknown axis
export const bad: FrameMeta<'nope'> = { name: 'Y', category: 'C' }
// @ts-expect-error unknown value
export const node: SceneNode = { frame: 'X', state: 'a', gate: ({ variants }) => variants.locale === 'fr' }
export const props = (p: ProviderProps): 'en' | 'es' => p.variants.locale
`,
    })
    expect(errors).toEqual([])
  })

  it('without a registry any axis name and string value is accepted', () => {
    const errors = compile({
      'frame.ts': `import type { ComponentState, FrameMeta } from 'TYPES'
export const meta: FrameMeta<'locale'> = { name: 'X', category: 'C', variants: ['locale'] }
export const state: ComponentState<'locale'> = { render: ({ variants }) => variants.locale.toUpperCase() }
`,
    })
    expect(errors).toEqual([])
  })
})
