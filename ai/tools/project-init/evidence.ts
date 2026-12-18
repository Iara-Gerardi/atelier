import ts from 'typescript'
import { extractStateCandidates } from '../state-manifest/extract'
import { walkGraph } from '../project-graph/scan'
import { fileId, hash, lineOf, readText, stringValue } from '../project-graph/source'
import type { ProjectGraph } from '../project-graph/types'

interface Screen {
  file: string
  route: string
  line: number
  frames: { name: string; states: string[] }[]
}

interface Navigation {
  from: string
  to: string
  file: string
  line: number
}

const appPage = /^(?:src\/)?app\/(?:(.+)\/)?page\.[jt]sx?$/
const pagesPage = /^(?:src\/)?pages\/(.+)\.[jt]sx?$/
const globalSignal = /\b(?:use(?:Theme|Locale|Language|Translations?|Session|Auth|Role|Permissions?|FeatureFlag|Flags)|get(?:Session|Locale|ServerSession)|(?:Theme|Locale|Auth|Session|Flag|FeatureFlag)Provider|auth|locale|language|theme|role|featureFlags?)\b/i
const excludedAppPath = /^(?:(?:src\/)?\.?atelier\/|(?:__tests__|tests|fixtures)\/)|(?:^|\/)(?:__tests__|__fixtures__)(?:\/|$)/
const secretPath = /(?:^|\/)(?:secrets?|credentials?)(?:[./_-]|$)/i

function nextRoute(file: string): string | undefined {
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

function routeLiteral(value?: string): string | undefined {
  if (!value?.startsWith('/') || value.startsWith('//')) return
  return value.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/'
}

function navigationPath(node: ts.CallExpression): string | undefined {
  const expression = node.expression
  const navigate = ts.isIdentifier(expression) && /^(navigate|redirect|permanentRedirect)$/.test(expression.text)
  const router = ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
    && /^(router|navigation|history)$/.test(expression.expression.text) && /^(push|replace|navigate)$/.test(expression.name.text)
  if (navigate || router) return routeLiteral(stringValue(node.arguments[0]))
}

export function collectInitEvidence(root: string, graph: ProjectGraph) {
  const sourceFiles = new Map<string, string>()
  const screenRoutes: Omit<Screen, 'frames'>[] = []
  const literalLinks = new Map<string, { route: string; line: number }[]>()
  const signals: { file: string; line: number; expression: string }[] = []
  const jsx = new Set<string>()
  for (const [file, digest] of Object.entries(graph.files)) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || excludedAppPath.test(file) || secretPath.test(file)) continue
    const source = readText(root, file)
    if (hash(source) !== digest) throw new Error('Source changed while reading init evidence. Run atelier init again.')
    sourceFiles.set(file, source)
    const screen = nextRoute(file)
    if (screen !== undefined) screenRoutes.push({ file, route: screen, line: 1 })
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const links: { route: string; line: number }[] = []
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
          const route = routeLiteral(stringValue(value))
          if (!route) continue
          if (name === 'path') screenRoutes.push({ file, route, line: lineOf(prop) })
          else links.push({ route, line: lineOf(prop) })
        }
      }
      if (ts.isCallExpression(node)) {
        const route = navigationPath(node)
        if (route) links.push({ route, line: lineOf(node) })
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    if (links.length) literalLinks.set(file, links)
  }

  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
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
  for (const [file, candidates] of statesBySource) {
    for (const candidate of candidates) {
      if (globalSignal.test(candidate.axis)) signals.push({
        file, line: candidate.evidence[0].line, expression: candidate.axis + '=' + candidate.value,
      })
    }
  }
  const branchEvidence = new Map<string, { id: string; line: number; condition: string }[]>()
  for (const branch of graph.branches) {
    const condition = branch.expression.replace(/(['"`])[^\n]{60,}?\1/g, '<literal>').slice(0, 140)
    if (sourceFiles.has(branch.file) && globalSignal.test(condition)) signals.push({ file: branch.file, line: branch.line, expression: condition })
    if (!statesBySource.has(branch.file)) continue
    const evidence = branchEvidence.get(branch.file) ?? []
    evidence.push({ id: branch.id, line: branch.line, condition })
    branchEvidence.set(branch.file, evidence)
  }
  for (const node of graph.nodes) {
    if (node.kind === 'symbol' && node.line && sourceFiles.has(node.file) && globalSignal.test(node.name)) {
      signals.push({ file: node.file, line: node.line, expression: node.name })
    }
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

  const uniqueRoutes = [...new Map(screenRoutes.map(route => [route.route, route])).values()]
  const routesByPath = new Map(uniqueRoutes.map(route => [route.route, route]))
  const navigation: Navigation[] = []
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
  const screens = uniqueRoutes.map(screen => {
    let reachable = reachableByFile.get(screen.file)
    if (!reachable) {
      reachable = new Set([...walkGraph(graph, [fileId(screen.file)], {
        kinds: runtimeEdges,
        exclude: new Set([...screenFiles].filter(file => file !== screen.file).flatMap(file => routeOwners.get(file) ?? [])),
      }).keys()].flatMap(id => nodes.get(id)?.file ?? []))
      reachableByFile.set(screen.file, reachable)
    }
    const ambiguous = screenRoutes.filter(route => route.file === screen.file).length > 1
    for (const file of ambiguous ? [] : reachable) {
      for (const link of literalLinks.get(file) ?? []) {
        const target = routesByPath.get(link.route)
        if (target && target.route !== screen.route) {
          navigation.push({ from: screen.route, to: target.route, file, line: link.line })
        }
      }
    }
    return {
      ...screen,
      frames: graph.frames.filter(frame => frameSources.get(frame.id)?.includes(screen.file))
        .map(frame => ({ name: frame.name, states: frame.states })),
    }
  })
  return {
    screens, navigation, signals, frames,
    existingScenes: graph.nodes.filter(node => node.kind === 'scene').map(({ name, file }) => ({ name, file })),
    declaredVariants: graph.variants,
  }
}
