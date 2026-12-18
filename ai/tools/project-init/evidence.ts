import ts from 'typescript'
import { extractStateCandidates } from '../state-candidates/extract'
import { walkGraph } from '../project-graph/scan'
import { GraphIndex } from '../project-graph/graph-index'
import { fileId, hash, lineOf, readText } from '../project-graph/source'
import type { ProjectGraph } from '../project-graph/types'

export interface Screen {
  file: string
  /** Route pattern without the locale segment (`/view/[token]`). */
  route: string
  line: number
  frames: { name: string; states: string[] }[]
  /** Set when the page only redirects: links to it pass through to the target. */
  redirect?: string
  /** Set when the page component cannot be previewed (async or server-only). */
  blocked?: string
}

export type TransitionKind = 'link' | 'router' | 'redirect'

/** One observed navigation: from a screen to another, with what the app actually writes. */
export interface Transition {
  from: string
  to: string
  /** The literal as written (`/en/login`, `/canvas/${id}`). */
  raw: string
  /** What the app navigates to: the raw literal when static, else the target route pattern. */
  href: string
  /** Locale prefix that was removed to match the route. */
  locale?: string
  /** Redirect-only routes this transition passes through. */
  via?: string[]
  kind: TransitionKind
  /** How a user triggers it: `Click "Back to login"`, `Submit form`, `Redirect`. */
  trigger: string
  file: string
  line: number
  /** In a component that many routes render (header, footer): a graph edge, not a flow step. */
  globalNav?: true
}

/** A navigation literal whose target matches no route. */
export interface UnmatchedLink { from: string; raw: string; file: string; line: number }

interface LinkSite { raw: string; pattern: string; kind: TransitionKind; trigger: string; line: number }

const appPage = /^(?:src\/)?app\/(?:(.+)\/)?page\.[jt]sx?$/
const pagesPage = /^(?:src\/)?pages\/(.+)\.[jt]sx?$/
const excludedAppPath = /^(?:(?:src\/)?\.?atelier\/|(?:__tests__|tests|fixtures)\/)|(?:^|\/)(?:__tests__|__fixtures__)(?:\/|$)/
const secretPath = /(?:^|\/)(?:secrets?|credentials?)(?:[./_-]|$)/i
/** A link in a component that at least this many routes render is shared navigation. */
export const GLOBAL_NAV_ROUTES = 3

/** Next.js route of a page file (app or pages router), without route groups and the locale segment. */
export function nextRoute(file: string): string | undefined {
  const app = appPage.exec(file)
  if (app) {
    const parts = (app[1] ?? '').split('/').filter(Boolean)
    if (parts.some(part => part.startsWith('@') || /^\(\.{1,3}\)/.test(part) || part.startsWith('_'))) return
    const segments = parts.filter(part => !part.startsWith('('))
    if (['[locale]', '[lang]'].includes(segments[0])) segments.shift()
    return '/' + segments.join('/')
  }
  const page = pagesPage.exec(file)?.[1]
  if (page && !/^(?:api\/|_)/.test(page)) return '/' + page.replace(/(?:^|\/)index$/, '')
}

/** Raw text and a matchable pattern (`*` for dynamic parts) of a path expression. */
function pathExpression(node: ts.Expression | undefined, ast: ts.SourceFile): { raw: string; pattern: string } | undefined {
  if (!node) return undefined
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression
  if (ts.isStringLiteralLike(node)) return { raw: node.text, pattern: node.text }
  if (ts.isTemplateExpression(node)) {
    let raw = node.head.text
    let pattern = node.head.text
    for (const span of node.templateSpans) {
      raw += '${' + span.expression.getText(ast) + '}' + span.literal.text
      pattern += '*' + span.literal.text
    }
    return { raw, pattern }
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = pathExpression(node.left, ast) ?? { raw: '${' + node.left.getText(ast) + '}', pattern: '*' }
    const right = pathExpression(node.right, ast) ?? { raw: '${' + node.right.getText(ast) + '}', pattern: '*' }
    return { raw: left.raw + right.raw, pattern: left.pattern + right.pattern }
  }
  if (ts.isObjectLiteralExpression(node)) {
    const pathname = node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(ast) === 'pathname')
    return pathname && pathExpression(pathname.initializer, ast)
  }
}

function collapse(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

/** Visible text of a JSX element: aria-label, then text children. */
function elementText(node: ts.Node, ast: ts.SourceFile): string | undefined {
  const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
  if (!opening) return undefined
  const label = opening.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(ast) === 'aria-label')?.initializer
  if (label && ts.isStringLiteral(label)) return label.text
  let text = ''
  const visit = (current: ts.Node) => {
    if (ts.isJsxText(current)) text += ' ' + current.text
    else if (ts.isJsxExpression(current) && current.expression && ts.isStringLiteralLike(current.expression)) text += ' ' + current.expression.text
    else ts.forEachChild(current, visit)
  }
  if (ts.isJsxElement(node)) node.children.forEach(visit)
  return collapse(text).slice(0, 60) || undefined
}

/** The JSX element owning an attribute. */
function attributeElement(attribute: ts.JsxAttribute): ts.Node {
  const opening = attribute.parent.parent
  return ts.isJsxOpeningElement(opening) ? opening.parent : opening
}

function eventTrigger(attribute: ts.JsxAttribute, ast: ts.SourceFile): string {
  const event = attribute.name.getText(ast)
  const element = attributeElement(attribute)
  if (event === 'onSubmit') return 'Submit form'
  const text = elementText(element, ast)
  const verb = event === 'onClick' ? 'Click' : event.replace(/^on/, '')
  return text ? `${verb} "${text}"` : `${verb} ${(ts.isJsxElement(element) ? element.openingElement : element as ts.JsxSelfClosingElement).tagName.getText(ast)}`
}

/** How a navigation call is triggered: the event handler that contains it, or what runs it. */
function callTrigger(call: ts.CallExpression, ast: ts.SourceFile, kind: TransitionKind): string {
  for (let node: ts.Node = call; node.parent; node = node.parent) {
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText(ast))) return eventTrigger(node, ast)
    if (ts.isCallExpression(node) && node !== call && /^(?:React\.)?use(?:Layout)?Effect$/.test(node.expression.getText(ast))) return 'Automatic (effect)'
    // A named handler: find where the JSX passes it.
    const name = ts.isFunctionDeclaration(node) && node.name ? node.name.text
      : (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : undefined
    if (name && !/^[A-Z]/.test(name)) {
      let found: string | undefined
      const visit = (current: ts.Node) => {
        if (found) return
        if (ts.isJsxAttribute(current) && /^on[A-Z]/.test(current.name.getText(ast)) && current.initializer && ts.isJsxExpression(current.initializer)
          && current.initializer.expression && new RegExp('\\b' + name + '\\b').test(current.initializer.expression.getText(ast))) found = eventTrigger(current, ast)
        ts.forEachChild(current, visit)
      }
      visit(ast)
      if (found) return found
    }
  }
  return kind === 'redirect' ? 'Redirect' : 'Automatic'
}

function navigationCall(node: ts.CallExpression): TransitionKind | undefined {
  const expression = node.expression
  if (ts.isIdentifier(expression) && /^(?:redirect|permanentRedirect)$/.test(expression.text)) return 'redirect'
  if (ts.isIdentifier(expression) && expression.text === 'navigate') return 'router'
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
    && /^(?:router|navigation|history)$/.test(expression.expression.text) && /^(?:push|replace|navigate)$/.test(expression.name.text)) return 'router'
}

/** Next.js `basePath` from next.config, when it is a literal. */
function basePathOf(root: string, files: Iterable<string>): string {
  for (const file of files) {
    if (!/^next\.config\.[cm]?[jt]s$/.test(file)) continue
    const match = /basePath\s*:\s*['"`](\/[^'"`]*)['"`]/.exec(readText(root, file))
    if (match) return match[1].replace(/\/$/, '')
  }
  return ''
}

interface RoutePattern { route: string; segments: string[] }

/** Score how specifically `segments` matches a route pattern; undefined when it does not. */
function matchScore(segments: string[], pattern: string[]): number | undefined {
  let score = 0
  for (let i = 0; i < pattern.length; i++) {
    const part = pattern[i]
    const optional = /^\[\[\.\.\..+\]\]$/.test(part)
    if (optional || /^\[\.\.\..+\]$/.test(part)) {
      if (i !== pattern.length - 1) return undefined
      if (!optional && segments.length <= i) return undefined
      return score + 1
    }
    const segment = segments[i]
    if (segment === undefined) return undefined
    if (/^\[.+\]$/.test(part)) score += 2
    else if (segment === part) score += 3
    else return undefined
  }
  return segments.length === pattern.length ? score : undefined
}

export function matchRoute(path: string, routes: RoutePattern[]): string | undefined {
  const segments = path.split('/').filter(Boolean)
  let best: { route: string; score: number } | undefined
  for (const item of routes) {
    // A dynamic piece of the literal (`*`) can only fill a dynamic segment.
    const score = matchScore(segments, item.segments)
    if (score === undefined) continue
    if (segments.some((segment, i) => segment.includes('*') && !(item.segments[Math.min(i, item.segments.length - 1)] ?? '').startsWith('['))) continue
    if (!best || score > best.score || (score === best.score && item.route < best.route)) best = { route: item.route, score }
  }
  return best?.route
}

/** Normalize a link pattern to a route path: drop basePath, query, hash, trailing slash and locale prefix. */
export function normalizeLink(pattern: string, options: { basePath: string; locales: string[]; localized: boolean }): { path: string; locale?: string } | undefined {
  if (!pattern.startsWith('/') || pattern.startsWith('//')) return undefined
  let path = pattern.split(/[?#]/, 1)[0]
  if (options.basePath && (path === options.basePath || path.startsWith(options.basePath + '/'))) path = path.slice(options.basePath.length) || '/'
  path = path.replace(/\/+$/, '') || '/'
  const [first] = path.split('/').filter(Boolean)
  let locale: string | undefined
  if (first && (options.locales.includes(first) || (first === '*' && options.localized))) {
    if (first !== '*') locale = first
    path = path.slice(first.length + 1) || '/'
  }
  return { path, ...(locale ? { locale } : {}) }
}

export function collectInitEvidence(root: string, graph: ProjectGraph, options: { locales?: string[] } = {}) {
  const sourceFiles = new Map<string, string>()
  const screenRoutes: Omit<Screen, 'frames'>[] = []
  const linkSites = new Map<string, LinkSite[]>()
  const redirects = new Map<string, LinkSite>()
  const jsx = new Set<string>()
  for (const [file, digest] of Object.entries(graph.files)) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || excludedAppPath.test(file) || secretPath.test(file)) continue
    const source = readText(root, file)
    if (hash(source) !== digest) throw new Error('Source changed while reading init evidence. Run atelier init again.')
    sourceFiles.set(file, source)
    const screen = nextRoute(file)
    if (screen !== undefined) screenRoutes.push({ file, route: screen, line: 1 })
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const links: LinkSite[] = []
    function visit(node: ts.Node) {
      if (ts.isJsxOpeningFragment(node)) jsx.add(file)
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        jsx.add(file)
        const tag = node.tagName.getText(ast)
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || !prop.initializer) continue
          const name = prop.name.getText(ast)
          if (!['Link', 'NavLink', 'a', 'Route'].includes(tag)) continue
          if (name !== 'href' && name !== 'to' && (name !== 'path' || tag !== 'Route')) continue
          const value = ts.isJsxExpression(prop.initializer) ? prop.initializer.expression : prop.initializer
          const target = pathExpression(value, ast)
          if (!target?.pattern.startsWith('/') || target.pattern.startsWith('//')) continue
          if (name === 'path') { screenRoutes.push({ file, route: target.pattern.replace(/\/$/, '') || '/', line: lineOf(prop) }); continue }
          const element = ts.isJsxOpeningElement(node) ? node.parent : node
          const text = elementText(element, ast)
          links.push({ ...target, kind: 'link', line: lineOf(prop), trigger: text ? `Click "${text}"` : `Click link to ${target.raw}` })
        }
      }
      if (ts.isCallExpression(node)) {
        const kind = navigationCall(node)
        const target = kind && pathExpression(node.arguments[0], ast)
        if (kind && target?.pattern.startsWith('/') && !target.pattern.startsWith('//')) {
          const site = { ...target, kind, line: lineOf(node), trigger: callTrigger(node, ast, kind) }
          links.push(site)
          if (kind === 'redirect' && !redirects.has(file)) redirects.set(file, site)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    if (links.length) linkSites.set(file, links)
  }

  const nodes = GraphIndex.nodes(graph.nodes).byId
  const frameSources = new Map(graph.frames.map(frame => [
    frame.id,
    [...new Set(frame.components.flatMap(id => {
      const file = nodes.get(id)?.file
      return file && sourceFiles.has(file) ? [file] : []
    }))],
  ]))
  const represented = new Set([...frameSources.values()].flat())
  const candidates = [...jsx].filter(file => !represented.has(file) && (screenRoutes.some(screen => screen.file === file)
    || /(?:^|\/)components\//.test(file) || /(?:^|\/)[A-Z][^/]*\.[jt]sx$/.test(file)))
  const statesBySource = new Map([...new Set([...represented, ...candidates])].map(file => {
    const states = extractStateCandidates(sourceFiles.get(file)!, file)
    return [file, states.map(state => ({
      id: state.id, axis: state.axis, value: state.value, component: state.component, subject: state.subject,
      evidence: state.evidence.map(({ line, kind }) => ({ file, line, kind })),
    }))] as const
  }))
  const branchEvidence = new Map<string, { id: string; line: number; condition: string }[]>()
  for (const branch of graph.branches) {
    if (!statesBySource.has(branch.file)) continue
    const condition = branch.expression.replace(/(['"`])[^\n]{60,}?\1/g, '<literal>').slice(0, 140)
    const evidence = branchEvidence.get(branch.file) ?? []
    evidence.push({ id: branch.id, line: branch.line, condition })
    branchEvidence.set(branch.file, evidence)
  }

  const frames = [
    ...graph.frames.map(frame => ({
      id: frame.id, name: frame.name, file: frame.file, declared: frame.states, sources: frameSources.get(frame.id) ?? [],
    })),
    ...candidates.map(file => ({
      id: fileId(file), name: null, file, declared: [] as string[], sources: [file],
    })),
  ].map(frame => ({
    ...frame,
    candidates: frame.sources.flatMap(file => statesBySource.get(file) ?? []),
    branches: frame.sources.flatMap(file => (branchEvidence.get(file) ?? []).map(branch => ({ file, ...branch }))),
  }))

  // --- Navigation ---------------------------------------------------------------
  const uniqueRoutes = [...new Map(screenRoutes.map(route => [route.route, route])).values()]
  const patterns = uniqueRoutes.map(route => ({ route: route.route, segments: route.route.split('/').filter(Boolean) }))
  const localized = screenRoutes.some(route => /(?:^|\/)\[(?:locale|lang)\]\//.test(route.file))
  const normalize = { basePath: basePathOf(root, Object.keys(graph.files)), locales: options.locales ?? [], localized }
  const resolve = (site: LinkSite) => {
    const normalized = normalizeLink(site.pattern, normalize)
    return normalized && { ...normalized, route: matchRoute(normalized.path, patterns) }
  }
  // Pages that render nothing and only redirect are passed through.
  const redirectOnly = new Map<string, { target: string; site: LinkSite }>()
  for (const route of uniqueRoutes) {
    const site = redirects.get(route.file)
    const target = site && !jsx.has(route.file) ? resolve(site)?.route : undefined
    if (site && target && target !== route.route) redirectOnly.set(route.route, { target, site })
  }
  const passThrough = (route: string) => {
    const via: string[] = []
    while (redirectOnly.has(route) && via.length < 5 && !via.includes(route)) { via.push(route); route = redirectOnly.get(route)!.target }
    return { route, via }
  }

  const screenFiles = new Set(screenRoutes.map(screen => screen.file))
  const routeOwners = new Map<string, string[]>()
  for (const node of graph.nodes) {
    if (!screenFiles.has(node.file)) continue
    const ids = routeOwners.get(node.file) ?? []
    ids.push(node.id)
    routeOwners.set(node.file, ids)
  }
  const runtimeEdges = new Set(['contains', 'renders', 'calls', 'uses', 'references'])
  const reachableByFile = new Map<string, Set<string>>()
  const reach = (file: string) => {
    let reachable = reachableByFile.get(file)
    if (!reachable) {
      reachable = new Set([...walkGraph(graph, [fileId(file)], {
        kinds: runtimeEdges,
        exclude: new Set([...screenFiles].filter(other => other !== file).flatMap(other => routeOwners.get(other) ?? [])),
      }).keys()].flatMap(id => nodes.get(id)?.file ?? []))
      reachableByFile.set(file, reachable)
    }
    return reachable
  }
  // How many routes render each file, to tell shared navigation from page links.
  const routesPerFile = new Map<string, number>()
  for (const screen of uniqueRoutes) {
    if (screenRoutes.filter(route => route.file === screen.file).length > 1) continue
    for (const file of reach(screen.file)) routesPerFile.set(file, (routesPerFile.get(file) ?? 0) + 1)
  }

  const navigation: Transition[] = []
  const unmatched: UnmatchedLink[] = []
  const seen = new Set<string>()
  const screens: Screen[] = uniqueRoutes.map(screen => {
    const redirect = redirectOnly.get(screen.route)
    const ambiguous = screenRoutes.filter(route => route.file === screen.file).length > 1
    for (const file of ambiguous || redirect ? [] : [...reach(screen.file)].sort()) {
      for (const site of linkSites.get(file) ?? []) {
        const resolved = resolve(site)
        if (!resolved) continue
        if (!resolved.route) {
          // Only dynamic literals are reported; static ones are usually API or external paths.
          if (site.pattern.includes('*') && !seen.has(screen.route + '\0' + site.raw)) {
            seen.add(screen.route + '\0' + site.raw)
            unmatched.push({ from: screen.route, raw: site.raw, file, line: site.line })
          }
          continue
        }
        const { route: to, via } = passThrough(resolved.route)
        if (to === screen.route) continue
        navigation.push({
          from: screen.route, to, raw: site.raw, href: site.pattern.includes('*') ? resolved.route : site.raw,
          ...(resolved.locale ? { locale: resolved.locale } : {}), ...(via.length ? { via } : {}),
          kind: site.kind, trigger: site.trigger, file, line: site.line,
          ...(file !== screen.file && (routesPerFile.get(file) ?? 0) >= GLOBAL_NAV_ROUTES ? { globalNav: true as const } : {}),
        })
      }
    }
    return {
      ...screen,
      ...(redirect ? { redirect: redirect.target } : {}),
      frames: graph.frames.filter(frame => frameSources.get(frame.id)?.includes(screen.file))
        .map(frame => ({ name: frame.name, states: frame.states })),
    }
  })
  return {
    screens, navigation, unmatched, frames,
    existingScenes: graph.nodes.filter(node => node.kind === 'scene').map(({ name, file }) => ({ name, file })),
    declaredVariants: graph.variants,
  }
}
