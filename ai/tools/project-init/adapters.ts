import path from 'node:path'
import { at } from './analysis'
import { Raw, Unresolved, printLit, someLit, toJson, type Lit } from './literals'
import type { ProjectIndex } from './runtime-deps'
import type { Provenance } from './scenarios'
import { posix } from '../project-graph/source'

/**
 * Test adapters for React contexts. A frame whose render tree reads a context
 * that nothing inside it provides gets a wrapper that sets the scenario value:
 *
 * - `provider`: the context object is exported, so the frame renders
 *   `<Context.Provider value={…}>` from the real module.
 * - `mirror`: only hooks and providers are exported. Atelier writes a mock
 *   mirror at `atelier/mocks/<same path>` whose hooks read an Atelier scenario
 *   context and whose providers pass children through. Outside a scenario the
 *   hooks return the context's static default, or a synthetic value. The real
 *   module's types are imported type-only, so the mirror is checked against
 *   the real contract and never loads real session code.
 *
 * No adapter reads environment variables, credentials or the network.
 */

export interface Adapter {
  context: string
  kind: 'provider' | 'mirror'
  /** Project file (posix, relative to the root) that exports the wrapper. */
  module: string
  /** `Context` for a provider adapter (rendered as `Context.Provider`), or the mirror's wrapper component. */
  export: string
  fallback: { value: Lit; provenance: Provenance }
}

export type AdapterResult = Adapter | { unmet: string }

export interface AdapterPlan {
  adapters: Map<string, AdapterResult>
  /** Mirror files to write, keyed by path relative to the atelier directory. */
  files: Map<string, string>
  /** Mirror file → context ids it adapts, to drop them if the mirror fails to typecheck. */
  mirrors: Map<string, string[]>
}

const plain = (value: Lit | undefined): value is Lit => value !== undefined && !(value instanceof Raw)
  && !someLit(value, item => item instanceof Unresolved || item instanceof Raw)

export function planAdapters(index: ProjectIndex, needed: Set<string>, options: {
  root: string
  /** Atelier directory relative to the root (`atelier` or `src/atelier`). */
  atelier: string
  /** Returns the current text of a file under the atelier directory, if any. */
  existing: (file: string) => string | undefined
  isGenerated: (text: string) => boolean
}): AdapterPlan {
  const plan: AdapterPlan = { adapters: new Map(), files: new Map(), mirrors: new Map() }
  const fallbackOf = (id: string): Adapter['fallback'] | undefined => {
    const context = index.contexts.get(id)!
    if (plain(context.defaultValue) && context.defaultValue !== null) {
      return { value: context.defaultValue, provenance: { source: 'context-default', ref: at(context), detail: 'createContext default' } }
    }
    const ready = context.scenarios.find(item => item.key === 'ready' || item.key === 'authenticated') ?? context.scenarios[0]
    return ready && { value: ready.value, provenance: { source: 'synthetic', ref: at(context), detail: 'derived from the context value type' } }
  }
  const byModule = new Map<string, string[]>()
  for (const id of [...needed].sort()) {
    const context = index.contexts.get(id)
    if (!context) { plan.adapters.set(id, { unmet: 'context declaration not found' }); continue }
    const fallback = fallbackOf(id)
    if (!fallback) { plan.adapters.set(id, { unmet: 'its value type has no static shape' }); continue }
    if (context.exported) {
      plan.adapters.set(id, { context: id, kind: 'provider', module: context.file, export: context.name, fallback })
      continue
    }
    const list = byModule.get(context.file) ?? []
    list.push(id)
    byModule.set(context.file, list)
  }
  for (const [file, needed] of byModule) {
    // A mirror replaces the whole module, so every context it declares gets a scenario hook.
    const ids = (index.files.get(file)?.contexts ?? []).map(item => item.id).filter(id => needed.includes(id) || !plan.adapters.has(id))
    const unmet = (reason: string) => { for (const id of ids) plan.adapters.set(id, { unmet: reason }) }
    const module = index.files.get(file)?.contextModule
    if (!module?.mirrorable) { unmet(`the context is not exported and ${file} cannot be mirrored (${module?.reason ?? 'unknown exports'})`); continue }
    const shapeless = ids.find(id => !fallbackOf(id) || !module.exports.some(item => item.kind === 'hook' && item.context === id))
    if (shapeless) { unmet(`${index.contexts.get(shapeless)!.name} in ${file} has no exported hook or static value shape`); continue }
    const inSrc = options.atelier.startsWith('src/')
    if (inSrc && !file.startsWith('src/')) { unmet(`${file} is outside src/, where mock mirrors apply`); continue }
    const mirror = 'mocks/' + (inSrc ? file.slice(4) : file).replace(/\.[cm]?[jt]sx?$/, '.tsx')
    const current = options.existing(mirror) ?? options.existing(mirror.replace(/\.tsx$/, '.ts'))
    if (current !== undefined && !options.isGenerated(current)) { unmet(`a project mock already replaces ${file}`); continue }
    const real = posix(path.relative(path.dirname(path.join(options.atelier, mirror)), file)).replace(/\.[cm]?[jt]sx?$/, '')
    const lines = [
      "'use client'",
      '// Atelier test adapter: previews read context values from the current scenario instead of the app\'s providers.',
      "import { createContext, useContext, type ReactNode } from 'react'",
      'import type * as Real from ' + JSON.stringify(real.startsWith('.') ? real : './' + real),
      '',
    ]
    for (const id of ids) {
      const context = index.contexts.get(id)!
      const hook = module.exports.find(item => item.kind === 'hook' && item.context === id)!
      const fallback = fallbackOf(id)!
      let printed: string
      try { printed = printLit(fallback.value, { importName: () => { throw new Error('import') } }) }
      catch { printed = JSON.stringify(toJson(fallback.value)) }
      const wrapper = 'Atelier' + context.name
      lines.push(
        `type ${context.name}Value = ReturnType<typeof Real.${hook.name}>`,
        `const ${context.name}Scenario = createContext<{ value: ${context.name}Value } | null>(null)`,
        `// ${fallback.provenance.source === 'context-default' ? 'The createContext default' : 'Synthetic value'} (${fallback.provenance.ref}), used outside a scenario.`,
        `const ${context.name}Fallback: ${context.name}Value = ${printed}`,
        '',
        `/** Sets the ${context.name} value for the wrapped preview. */`,
        `export function ${wrapper}({ value, children }: { value: ${context.name}Value; children?: ReactNode }) {`,
        `  return <${context.name}Scenario.Provider value={{ value }}>{children}</${context.name}Scenario.Provider>`,
        '}',
        '',
      )
      for (const item of module.exports.filter(entry => entry.kind === 'hook' && entry.context === id)) {
        lines.push(`export const ${item.name}: typeof Real.${item.name} = () => useContext(${context.name}Scenario)?.value ?? ${context.name}Fallback`)
      }
      lines.push('')
      plan.adapters.set(id, { context: id, kind: 'mirror', module: posix(path.join(options.atelier, mirror)), export: wrapper, fallback })
    }
    for (const item of module.exports.filter(entry => entry.kind === 'provider')) {
      lines.push(`export const ${item.name}: typeof Real.${item.name} = ({ children }) => <>{children}</>`)
    }
    plan.files.set(mirror, lines.join('\n').trimEnd() + '\n')
    plan.mirrors.set(mirror, ids)
  }
  return plan
}
