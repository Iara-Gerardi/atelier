import ts from 'typescript'
import path from 'node:path'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import type { FileAnalysis } from './analysis'
import type { ProjectIndex } from './runtime-deps'
import { posix } from '../project-graph/source'

/**
 * Global axes ("variants") discovered statically from typed sources:
 *
 * - **locale**: a `[locale]`/`[lang]` route segment, a `locales` array or
 *   `messages/<locale>.json` files, and `locale`/`lang` props with the same values.
 * - **hook unions**: a project hook whose return type is a union of string
 *   literals (`useTheme(): 'light' | 'dark'`), consumed in several files.
 * - **prop unions**: the same axis-named prop (`theme`, `locale`, `role`, …)
 *   with the same literal union in several components.
 * - **auth**: a context whose value distinguishes a signed-in user. It is
 *   reported, but stays per-frame context scenarios (see `adapters.ts`).
 *
 * An axis is **proposed** when it has a finite value set, a default and at
 * least two consumer files (or a locale route segment). It is **promoted**
 * (written to `variants.ts`) only when an adapter can apply it in a preview:
 * a prop binding, the route param, a generated hook mirror that reads the
 * value from `atelier/axes.tsx`, or a generated `next-intl` provider. A
 * proposed axis without an adapter keeps `reason: 'no-adapter'`.
 */

export type AxisSource = 'route-segment' | 'locales-list' | 'messages' | 'hook-union' | 'prop-union' | 'context'
export type AxisAdapter = 'prop' | 'route-param' | 'hook-mirror' | 'next-intl'

export interface AxisCandidate {
  key: string
  label: string
  description: string
  values: string[]
  default: string
  status: 'promoted' | 'proposed' | 'declared'
  reason?: 'no-adapter' | 'too-few-consumers' | 'declared' | 'context-scenarios' | 'model-rejected' | 'invalid-default'
  detail?: string
  origin: 'static' | 'model'
  sources: { kind: AxisSource; evidence: string }[]
  /** Files that read the axis (consumer evidence), sorted. */
  consumers: string[]
  /** Routes whose render tree reaches a consumer. */
  routes: number
  adapters: AxisAdapter[]
  /** Props that bind to the axis value in frames (`locale`, `lang`, `theme`…). */
  props: string[]
  /** Declarations (`file#name`) whose use makes a frame subscribe to the axis. */
  hooks: string[]
}

export interface AxisFacts {
  file: string
  unionHooks: { name: string; values: string[]; line: number }[]
  /** Runtime (value) exports of the module, to decide whether a hook mirror can replace it. */
  runtimeExports: string[]
  locales: { values: string[]; default?: string; line: number }[]
}

const localeLike = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/
const vocabulary: Record<string, string> = {
  theme: 'theme', colorScheme: 'theme', appearance: 'theme', colorMode: 'theme',
  locale: 'locale', lang: 'locale', language: 'locale',
  role: 'role', density: 'density', dir: 'direction', direction: 'direction',
}
const labels: Record<string, [string, string]> = {
  locale: ['Locale', 'Language of the UI and its content.'],
  theme: ['Theme', 'Visual theme of the app.'],
  role: ['Role', 'Role of the signed-in user.'],
  density: ['Density', 'Spacing density of the UI.'],
  direction: ['Direction', 'Text direction.'],
  auth: ['Auth', 'Whether a user is signed in.'],
}

function stringUnion(type: ts.Type): string[] | undefined {
  const members = type.isUnion() ? type.types : [type]
  const values: string[] = []
  for (const member of members) {
    if (!member.isStringLiteral()) return undefined
    values.push(member.value)
  }
  return values.length >= 2 ? values : undefined
}

function lineOf(node: ts.Node) {
  return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1
}

/** Per-file facts, collected while the project is scanned (needs the checker). */
export function inspectAxes(sf: ts.SourceFile, checker: ts.TypeChecker, file: string): AxisFacts | undefined {
  const facts: AxisFacts = { file, unionHooks: [], runtimeExports: [], locales: [] }
  const moduleSymbol = checker.getSymbolAtLocation(sf)
  for (const symbol of moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    if (!(target.flags & ts.SymbolFlags.Value)) continue
    facts.runtimeExports.push(symbol.name)
    if (!/^use[A-Z]/.test(symbol.name)) continue
    const declaration = target.valueDeclaration
    if (!declaration) continue
    const signatures = checker.getTypeOfSymbolAtLocation(target, declaration).getCallSignatures()
    if (signatures.length !== 1) continue
    const values = stringUnion(signatures[0].getReturnType())
    if (values) facts.unionHooks.push({ name: symbol.name, values, line: lineOf(declaration) })
  }
  let defaultLocale: string | undefined
  const visit = (node: ts.Node) => {
    const named = (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.name && ts.isIdentifier(node.name) ? node : undefined
    const init = named?.initializer && unwrap(named.initializer)
    if (named && init && /^locales$/i.test((named.name as ts.Identifier).text) && ts.isArrayLiteralExpression(init)) {
      const values = init.elements.map(element => ts.isStringLiteralLike(element) ? element.text : '')
      if (values.length >= 2 && values.every(value => localeLike.test(value))) facts.locales.push({ values, line: lineOf(node) })
    }
    if (named && init && (named.name as ts.Identifier).text === 'defaultLocale' && ts.isStringLiteralLike(init) && localeLike.test(init.text)) defaultLocale = init.text
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (defaultLocale) for (const list of facts.locales) list.default = defaultLocale
  return facts.unionHooks.length || facts.locales.length ? facts : undefined
}

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isTypeAssertionExpression(node)) node = node.expression
  return node
}

/** `messages/en.json`, `src/messages/es.json`, `locales/en.json`, `public/locales/en/…`. */
function messageFiles(root: string): { locale: string; file: string }[] {
  const found: { locale: string; file: string }[] = []
  for (const dir of ['messages', 'src/messages', 'locales', 'src/locales', 'i18n/messages', 'src/i18n/messages']) {
    let entries: string[]
    try { entries = readdirSync(path.join(root, dir)) } catch { continue }
    for (const entry of entries.sort()) {
      const locale = entry.replace(/\.json$/, '')
      if (entry.endsWith('.json') && localeLike.test(locale)) found.push({ locale, file: dir + '/' + entry })
    }
    if (found.length) return found
  }
  try {
    for (const entry of readdirSync(path.join(root, 'public/locales')).sort()) if (localeLike.test(entry)) found.push({ locale: entry, file: 'public/locales/' + entry })
  } catch { /* none */ }
  return found
}

function dependsOn(root: string, name: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    return Boolean(pkg.dependencies?.[name] ?? pkg.devDependencies?.[name])
  } catch { return false }
}

export const localeSegment = /^(?:src\/)?app\/(?:\([^/]+\)\/)*\[(locale|lang)\]\//

export interface AxisInput {
  root: string
  analyses: Map<string, FileAnalysis>
  facts: Map<string, AxisFacts>
  index: ProjectIndex
  /** Route screens: page file and route pattern. */
  screens: { file: string; route: string }[]
  declared: Record<string, { values: string[]; default: string }>
  /** Whether init may write the hook-mirror and provider adapters (`atelier/providers.tsx` is absent or generated). */
  canWriteProviders: boolean
  /** Atelier directory relative to the root. */
  atelier: string
}

export function discoverAxes(input: AxisInput): AxisCandidate[] {
  const { analyses, facts, index } = input
  const byKey = new Map<string, AxisCandidate>()
  const candidate = (key: string, values: string[]) => {
    let item = byKey.get(key)
    if (!item) {
      const [label, description] = labels[key] ?? [key[0].toUpperCase() + key.slice(1), `Global ${key} axis.`]
      item = { key, label, description, values: [...values], default: values[0], status: 'proposed', origin: 'static', sources: [], consumers: [], routes: 0, adapters: [], props: [], hooks: [] }
      byKey.set(key, item)
    }
    return item
  }
  const consumers = new Map<string, Set<string>>()
  const consume = (key: string, file: string) => {
    const set = consumers.get(key) ?? new Set<string>()
    set.add(file)
    consumers.set(key, set)
  }

  // Locale: route segment, locale lists, message files.
  const segmentPages = input.screens.filter(screen => localeSegment.test(screen.file))
  const lists = [...facts.values()].flatMap(item => item.locales.map(list => ({ ...list, file: item.file })))
  const messages = messageFiles(input.root)
  const localeValues = [...new Set([...lists.flatMap(list => list.values), ...messages.map(item => item.locale)])]
  if (localeValues.length >= 2) {
    const locale = candidate('locale', localeValues)
    for (const list of lists) locale.sources.push({ kind: 'locales-list', evidence: `${list.file}:${list.line}` })
    if (messages.length) locale.sources.push({ kind: 'messages', evidence: messages.map(item => item.file).join(', ') })
    const preferred = lists.find(list => list.default)?.default
    locale.default = preferred && localeValues.includes(preferred) ? preferred : localeValues.includes('en') ? 'en' : localeValues[0]
    if (segmentPages.length) {
      locale.sources.push({ kind: 'route-segment', evidence: segmentPages[0].file })
      locale.adapters.push('route-param')
      for (const page of segmentPages) consume('locale', page.file)
    }
    if (messages.some(item => item.file.endsWith('.json')) && dependsOn(input.root, 'next-intl') && input.canWriteProviders) locale.adapters.push('next-intl')
  }

  // Hook unions.
  for (const item of facts.values()) {
    for (const hook of item.unionHooks) {
      const raw = hook.name.slice(3)
      const name = raw[0].toLowerCase() + raw.slice(1)
      const key = vocabulary[name] ?? name
      if (byKey.has(key) && !hook.values.every(value => byKey.get(key)!.values.includes(value))) continue
      const axis = byKey.get(key) ?? candidate(key, hook.values)
      const id = item.file + '#' + hook.name
      axis.sources.push({ kind: 'hook-union', evidence: `${item.file}:${hook.line}` })
      axis.hooks.push(id)
      if (key === 'theme' && hook.values.includes('light')) axis.default = 'light'
      for (const decl of index.decls.values()) {
        if (decl.file !== item.file && decl.refs.some(ref => ref.id === id)) consume(key, decl.file)
      }
      const mirrorable = item.runtimeExports.every(name => item.unionHooks.some(other => other.name === name))
        && !(analyses.get(item.file)?.contexts.length)
      if (mirrorable && input.canWriteProviders && !(input.atelier.startsWith('src/') && !item.file.startsWith('src/'))) {
        if (!axis.adapters.includes('hook-mirror')) axis.adapters.push('hook-mirror')
      } else {
        axis.detail = `${item.file} also exports ${item.runtimeExports.filter(name => !item.unionHooks.some(other => other.name === name)).join(', ') || 'contexts'}, so it cannot be mirrored`
          + (input.canWriteProviders ? '' : '; atelier/providers.tsx is yours, so init does not wire axes into it')
      }
    }
  }

  // Axis-named props with the same literal union in several files (and locale props).
  const propUnions = new Map<string, { values: string[]; files: Set<string>; props: Set<string> }>()
  for (const analysis of analyses.values()) {
    for (const component of analysis.components) {
      for (const prop of component.branches.flatMap(branch => branch.props)) {
        const key = vocabulary[prop.name]
        if (!key || prop.kind !== 'enum' || prop.options.some(option => typeof option !== 'string') || prop.options.length < 2) continue
        const values = prop.options as string[]
        const signature = key + ':' + [...values].sort().join('|')
        const entry = propUnions.get(signature) ?? { values, files: new Set(), props: new Set() }
        entry.files.add(analysis.file)
        entry.props.add(prop.name)
        propUnions.set(signature, entry)
      }
    }
  }
  for (const [signature, entry] of [...propUnions].sort(([a], [b]) => a < b ? -1 : 1)) {
    const key = signature.split(':')[0]
    const existing = byKey.get(key)
    if (existing && !existing.values.every(value => entry.values.includes(value))) continue
    if (!existing && entry.files.size < 2) continue
    const axis = existing ?? candidate(key, entry.values)
    if (!existing && key === 'theme' && entry.values.includes('light')) axis.default = 'light'
    axis.sources.push({ kind: 'prop-union', evidence: [...entry.files].sort().join(', ') })
    for (const prop of entry.props) if (!axis.props.includes(prop)) axis.props.push(prop)
    if (!axis.adapters.includes('prop')) axis.adapters.push('prop')
    for (const file of entry.files) consume(key, file)
  }

  // Auth contexts: reported only; G1's context adapters give them per-frame states.
  for (const context of index.contexts.values()) {
    if (!context.scenarios.some(item => /^(?:authenticated|anonymous|signed-in|signed-out)$/.test(item.key))) continue
    const axis = candidate('auth', context.scenarios.map(item => item.key))
    axis.sources.push({ kind: 'context', evidence: `${context.file}:${context.line}` })
    axis.status = 'proposed'
    axis.reason = 'context-scenarios'
    axis.detail = `${context.name} is applied per frame as context scenarios (${context.scenarios.map(item => item.key).join(', ')}); declare an auth axis in variants.ts and providers.tsx to make it global`
  }

  // Route reach and promotion.
  const pages = input.screens.map(screen => analyses.get(screen.file)?.components.find(item => item.exported === 'default')?.decl).filter((id): id is string => Boolean(id))
  for (const axis of byKey.values()) {
    const files = consumers.get(axis.key) ?? new Set<string>()
    axis.consumers = [...files].sort()
    axis.routes = pages.filter(page => [...index.closure(page).keys()].some(id => files.has(id.slice(0, id.indexOf('#'))))).length
    axis.sources.sort((a, b) => a.kind === b.kind ? (a.evidence < b.evidence ? -1 : 1) : a.kind < b.kind ? -1 : 1)
    axis.adapters.sort()
    axis.props.sort()
    axis.hooks.sort()
    if (axis.reason === 'context-scenarios') continue
    if (input.declared[axis.key]) {
      axis.status = 'declared'
      axis.reason = 'declared'
      axis.values = input.declared[axis.key].values
      axis.default = input.declared[axis.key].default
      continue
    }
    const segment = axis.sources.some(source => source.kind === 'route-segment')
    if (!axis.values.includes(axis.default)) { axis.reason = 'invalid-default'; continue }
    if (axis.consumers.length < 2 && !segment) {
      axis.reason = 'too-few-consumers'
      axis.detail = `only ${axis.consumers.length ? axis.consumers.join(', ') : 'no file'} reads it`
      continue
    }
    if (!axis.adapters.length) { axis.reason = 'no-adapter'; continue }
    axis.status = 'promoted'
    delete axis.reason
    delete axis.detail
  }
  return [...byKey.values()].sort((a, b) => a.key < b.key ? -1 : 1)
}

/**
 * Generated adapter files for promoted axes: `axes.tsx` (the current values),
 * `providers.tsx` (wraps every frame), and one mirror per hook module.
 * Paths are relative to the atelier directory.
 */
export function axisFiles(axes: AxisCandidate[], options: { root: string; atelier: string }): Map<string, string> {
  const files = new Map<string, string>()
  const promoted = axes.filter(axis => axis.status === 'promoted')
  const mirrored = promoted.filter(axis => axis.adapters.includes('hook-mirror'))
  const intl = promoted.find(axis => axis.key === 'locale' && axis.adapters.includes('next-intl'))
  if (!mirrored.length && !intl) return files
  const defaults = Object.fromEntries(promoted.map(axis => [axis.key, axis.default]))
  files.set('axes.tsx', [
    "'use client'",
    '// Current values of the global axes in a preview. atelier/providers.tsx sets them from the',
    '// VariantBar; generated hook mirrors under atelier/mocks/ read them.',
    "import { createContext, useContext, type ReactNode } from 'react'",
    '',
    `const defaults: Record<string, string> = ${JSON.stringify(defaults)}`,
    'const Values = createContext<Record<string, string>>(defaults)',
    '',
    'export function AtelierAxes({ values, children }: { values: Record<string, string>; children?: ReactNode }) {',
    '  return <Values.Provider value={{ ...defaults, ...values }}>{children}</Values.Provider>',
    '}',
    '',
    'export function useAtelierAxis(key: string): string {',
    '  return useContext(Values)[key] ?? defaults[key]',
    '}',
    '',
  ].join('\n'))
  const lines = ["import type { ReactNode } from 'react'", "import { AtelierAxes } from './axes'"]
  let body = '<AtelierAxes values={variants}>{children}</AtelierAxes>'
  if (intl) {
    const messages = messageFiles(options.root).filter(item => item.file.endsWith('.json') && intl.values.includes(item.locale))
    lines.push("import { NextIntlClientProvider } from 'next-intl'")
    for (const item of messages) {
      const relative = posix(path.relative(path.join(options.root, options.atelier), path.join(options.root, item.file)))
      lines.push(`import messages_${item.locale.replace(/-/g, '_')} from ${JSON.stringify(relative)}`)
    }
    lines.push('', `const messages: Record<string, Record<string, unknown>> = { ${messages.map(item => `${JSON.stringify(item.locale)}: messages_${item.locale.replace(/-/g, '_')}`).join(', ')} }`)
    body = `<NextIntlClientProvider locale={variants.locale} messages={messages[variants.locale]}>${body}</NextIntlClientProvider>`
  }
  lines.push(
    '',
    '/** Wraps every frame: applies the global axes (VariantBar values) to the app code under preview. */',
    'export default function Providers({ variants, children }: { variants: Record<string, string>; children?: ReactNode }) {',
    `  return ${body}`,
    '}',
    '',
  )
  files.set('providers.tsx', lines.join('\n'))
  const inSrc = options.atelier.startsWith('src/')
  const modules = new Map<string, { axis: string; hook: string }[]>()
  for (const axis of mirrored) {
    for (const hook of axis.hooks) {
      const [file, name] = hook.split('#')
      modules.set(file, [...(modules.get(file) ?? []), { axis: axis.key, hook: name }])
    }
  }
  for (const [file, hooks] of [...modules].sort(([a], [b]) => a < b ? -1 : 1)) {
    const mirror = 'mocks/' + (inSrc ? file.slice(4) : file).replace(/\.[cm]?[jt]sx?$/, '.tsx')
    const dir = path.dirname(path.join(options.atelier, mirror))
    const real = posix(path.relative(dir, file)).replace(/\.[cm]?[jt]sx?$/, '')
    const axesModule = posix(path.relative(dir, path.join(options.atelier, 'axes')))
    files.set(mirror, [
      "'use client'",
      '// Atelier axis adapter: these hooks return the value of the global axis selected in the VariantBar.',
      `import type * as Real from ${JSON.stringify(real.startsWith('.') ? real : './' + real)}`,
      `import { useAtelierAxis } from ${JSON.stringify(axesModule.startsWith('.') ? axesModule : './' + axesModule)}`,
      '',
      ...hooks.map(({ axis, hook }) => `export const ${hook}: typeof Real.${hook} = () => useAtelierAxis(${JSON.stringify(axis)}) as ReturnType<typeof Real.${hook}>`),
      '',
    ].join('\n'))
  }
  return files
}

/** `existsSync` wrapper kept separate so tests can reason about provider ownership. */
export function providersOwnership(file: string, isGenerated: (text: string) => boolean): 'absent' | 'generated' | 'user' {
  if (!existsSync(file)) return 'absent'
  return isGenerated(readFileSync(file, 'utf8')) ? 'generated' : 'user'
}
