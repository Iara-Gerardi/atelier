import { builtinModules } from 'node:module'
import type { ComponentInfo, ContextDecl, DeclInfo, FileAnalysis, JsxUsage, Location, NetworkSite } from './analysis'

/**
 * What a component's render tree reaches at runtime: server-only modules,
 * async components, network effects and React contexts. The walk is over
 * top-level declarations, so an unrelated export in the same file does not
 * taint a component. Modules mirrored under `atelier/mocks/` stop the walk,
 * because the preview replaces them.
 */

const builtins = new Set(builtinModules.flatMap(name => [name, 'node:' + name]))
const serverPackages = /^(?:server-only|next\/headers|next\/cache|next\/server|next-intl\/server|@prisma\/client|pg|mysql2|better-sqlite3|postgres|@vercel\/postgres|@neondatabase\/serverless|mongodb|mongoose|ioredis|redis)$/

export function isServerOnlyModule(specifier: string) {
  return builtins.has(specifier) || specifier.startsWith('node:') || serverPackages.test(specifier)
}

export interface ServerOnly {
  reason: string
  chain: string[]
  evidence: Location
}

export interface RuntimeDeps {
  serverOnly?: ServerOnly
  network: NetworkSite[]
  serverActions: Location[]
  /** Contexts read in the closure and not provided inside it. */
  contexts: { id: string; line: number; file: string }[]
}

export interface ProvidedBy { file: string; line: number; via: string }

export class ProjectIndex {
  readonly decls = new Map<string, DeclInfo>()
  readonly components = new Map<string, ComponentInfo>()
  readonly contexts = new Map<string, ContextDecl>()
  readonly usages = new Map<string, JsxUsage[]>()
  private readonly closures = new Map<string, Map<string, { from?: string; line: number; render: boolean }>>()

  constructor(readonly files: Map<string, FileAnalysis>, readonly mocked: Set<string>) {
    for (const analysis of [...files.values()].sort((a, b) => a.file < b.file ? -1 : 1)) {
      for (const decl of Object.values(analysis.decls)) this.decls.set(decl.id, decl)
      for (const component of analysis.components) this.components.set(component.id, component)
      for (const context of analysis.contexts) this.contexts.set(context.id, context)
      for (const usage of analysis.usages) {
        const list = this.usages.get(usage.target) ?? []
        list.push(usage)
        this.usages.set(usage.target, list)
      }
    }
  }

  /** Breadth-first closure with parent pointers; stops at mocked and 'use server' modules. */
  closure(start: string) {
    const cached = this.closures.get(start)
    if (cached) return cached
    const parents = new Map<string, { from?: string; line: number; render: boolean }>([[start, { line: 0, render: false }]])
    const queue = [start]
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index]
      const decl = this.decls.get(id)
      if (!decl) continue
      const file = this.files.get(decl.file)
      if (id !== start && (this.mocked.has(decl.file) || file?.useServer)) continue
      for (const ref of decl.refs) {
        if (parents.has(ref.id)) continue
        parents.set(ref.id, { from: id, line: ref.line, render: ref.render })
        queue.push(ref.id)
      }
    }
    this.closures.set(start, parents)
    return parents
  }

  chain(start: string, end: string): string[] {
    const parents = this.closure(start)
    const chain: string[] = []
    for (let current: string | undefined = end; current; current = parents.get(current)?.from) chain.unshift(current)
    return chain
  }

  runtime(component: ComponentInfo): RuntimeDeps {
    const parents = this.closure(component.decl)
    const deps: RuntimeDeps = { network: [], serverActions: [], contexts: [] }
    const consumed = new Map<string, { id: string; line: number; file: string }>()
    const provided = new Set<string>()
    const seenFiles = new Set<string>()
    const ids = [...parents.keys()]
    for (const id of ids) {
      const decl = this.decls.get(id)
      if (!decl) continue
      const parent = parents.get(id)!
      const file = this.files.get(decl.file)
      const label = (target: string) => {
        const item = this.decls.get(target)
        return item ? item.file + '#' + item.name + (item.async ? ' (async)' : '') : target
      }
      const fail = (reason: string, evidence: Location) => {
        deps.serverOnly ??= { reason, chain: this.chain(component.decl, id).map(label), evidence }
      }
      if (id !== component.decl) {
        if (this.mocked.has(decl.file)) continue
        if (file?.useServer) {
          deps.serverActions.push({ file: decl.file, line: decl.line })
          continue
        }
        if (decl.async && parent.render) fail(`renders the async component ${decl.name}`, { file: decl.file, line: decl.line })
      }
      for (const external of decl.external) {
        if (isServerOnlyModule(external.specifier)) fail(`uses ${external.specifier}`, { file: decl.file, line: external.line })
      }
      if (!seenFiles.has(decl.file)) {
        seenFiles.add(decl.file)
        for (const effect of file?.sideEffectImports ?? []) {
          if (isServerOnlyModule(effect.specifier)) fail(`imports ${effect.specifier}`, { file: decl.file, line: effect.line })
        }
      }
      deps.network.push(...decl.network)
      for (const use of decl.contextUse) if (!consumed.has(use.id)) consumed.set(use.id, { ...use, file: decl.file })
      for (const item of decl.provides) provided.add(item.id)
    }
    deps.contexts = [...consumed.values()].filter(item => !provided.has(item.id)).sort((a, b) => a.id < b.id ? -1 : 1)
    deps.network.sort((a, b) => a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1)
    return deps
  }

  /** Layouts that provide a context to routes rendering the component (Next.js app router). */
  providedBy(component: ComponentInfo, context: string): ProvidedBy[] {
    const layouts = [...this.files.keys()].filter(file => /^(?:src\/)?app\/(?:.*\/)?layout\.[jt]sx?$/.test(file)).sort()
    const pages = [...this.files.keys()].filter(file => /^(?:src\/)?app\/(?:.*\/)?page\.[jt]sx?$/.test(file))
    const entry = (file: string) => this.files.get(file)?.components.find(item => item.exported === 'default')?.decl ?? file + '#default'
    const reaching = pages.filter(page => this.closure(entry(page)).has(component.decl) || component.file === page)
    const ancestors = new Set(reaching.flatMap(page => {
      const dir = page.slice(0, page.lastIndexOf('/'))
      return layouts.filter(layout => dir.startsWith(layout.slice(0, layout.lastIndexOf('/'))))
    }))
    const candidates = ancestors.size ? [...ancestors] : layouts
    const found: ProvidedBy[] = []
    for (const layout of candidates) {
      const start = entry(layout)
      const parents = this.closure(start)
      for (const [id] of parents) {
        if (!this.decls.get(id)?.provides.some(item => item.id === context)) continue
        const chain = this.chain(start, id)
        const first = chain[1] ?? id
        found.push({ file: layout, line: parents.get(first)?.line ?? 1, via: this.decls.get(first)?.name ?? id })
        break
      }
    }
    return found
  }
}
