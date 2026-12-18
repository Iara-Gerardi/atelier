import ts from 'typescript'
import { isUnresolvedType, synthesisContext, synthesize } from './fixtures'
import {
  ImportRef, Jsx, Raw, Unresolved, importSpecifier, isPlainObject, projectFile, promisedType, staticValue, unwrapExpression, urlPattern,
  type JsxNode, type Lit, type LitObject, type MediaRole, type StaticOptions,
} from './literals'

/**
 * Per-file facts for frame generation, collected while the project graph is
 * scanned (the type checker is available only then). Everything here is plain
 * data so cross-file decisions can be made afterwards without the checker.
 */

export interface Location { file: string; line: number }
export const at = (location: Location) => location.file + ':' + location.line

export interface NetworkSite extends Location {
  kind: 'fetch' | 'axios' | 'ky' | 'websocket' | 'eventsource' | 'xhr' | 'beacon'
  method: string
  /** Static URL or pattern with `*` for dynamic parts; null when unknown. */
  url: string | null
}

/** A top-level declaration and what it reaches at runtime. */
export interface DeclInfo {
  id: string
  file: string
  name: string
  line: number
  async: boolean
  refs: { id: string; line: number; render: boolean }[]
  external: { specifier: string; line: number }[]
  network: NetworkSite[]
  contextUse: { id: string; line: number }[]
  provides: { id: string; line: number }[]
}

export interface PropInfo {
  name: string
  optional: boolean
  inherited: boolean
  kind: 'enum' | 'boolean' | 'string' | 'number' | 'function' | 'node' | 'data' | 'any'
  options: (string | number)[]
  sample: Lit
  truncated: boolean
}

export interface PropBranch {
  discriminant?: { name: string; value: string | number | boolean }
  props: PropInfo[]
}

export interface MediaUse { prop: string; path: string; role: MediaRole; prefix: string; suffix: string; line: number }

export interface Target { role?: 'button' | 'link' | 'tab' | 'checkbox' | 'menuitem'; name?: string; text?: string }

export interface LocalState {
  name: string
  setter: string
  line: number
  values: { value: string | boolean; step: Target; expect?: string }[]
}

export interface FetchPattern {
  line: number
  sites: NetworkSite[]
  /** Project functions called by the effect; their closure supplies the request when no direct site exists. */
  calls: string[]
  loading?: { name: string; text?: string }
  error?: { name: string; role?: string; text?: string }
  data?: { name: string; ready: Lit; empty?: Lit; itemField?: string }
  emptyText?: string
  select?: { setter: string; name: string; enables?: string }
}

export interface ComponentInfo {
  id: string
  file: string
  exported: string
  name: string
  decl: string
  line: number
  async: boolean
  kind: 'visual' | 'provider' | 'controller'
  kindReason: string
  branches: PropBranch[]
  defaults: Record<string, Lit>
  children: { accepted: boolean; required: boolean; forwarded: boolean }
  acceptsAriaLabel: boolean
  media: MediaUse[]
  guards: { prop: string; pass: boolean; line: number; after: string[] }[]
  local: LocalState[]
  fetch?: FetchPattern
}

export interface JsxUsage extends Location {
  target: string
  attrs: Record<string, Lit | 'callback'>
  /** file:line that defined each copied value (an attribute or the constant it names). */
  refs: Record<string, string>
  dynamic: string[]
  children?: (string | JsxNode)[]
  childrenStatic: boolean
  summary: { text: boolean; svg: boolean; icon: boolean }
  complete: boolean
  dev: boolean
}

export interface ContextDecl extends Location {
  id: string
  name: string
  exported: boolean
  /** Static default passed to createContext, when it is plain data. */
  defaultValue?: Lit
  scenarios: { key: string; description: string; value: Lit }[]
}

export interface ContextModule {
  mirrorable: boolean
  reason?: string
  exports: { name: string; kind: 'context' | 'provider' | 'hook'; context?: string }[]
}

export interface FileAnalysis {
  file: string
  useClient: boolean
  useServer: boolean
  sideEffectImports: { specifier: string; line: number }[]
  decls: Record<string, DeclInfo>
  components: ComponentInfo[]
  usages: JsxUsage[]
  contexts: ContextDecl[]
  contextModule?: ContextModule
}

const lineOf = (node: ts.Node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1
const directive = (sf: ts.SourceFile, value: string) => sf.statements.slice(0, 3).some(statement =>
  ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression) && statement.expression.text === value)
const devFile = /(?:\.(?:dev|demo|stories|story|fixtures?)\.[cm]?[jt]sx?$|(?:^|\/)(?:__fixtures__|fixtures|demo)\/)/
const iconPackage = /^(?:lucide-react|@heroicons\/|react-icons|@radix-ui\/react-icons|@tabler\/icons-react|@phosphor-icons\/|phosphor-react|react-feather)/
const keptInherited = new Set(['children', 'aria-label', 'disabled'])
const loadingField = /^(?:is)?(?:loading|pending|initializing|fetching|checking|ready)$/i
const userField = /^(?:user|session|account|profile|viewer|me|currentUser)$/

function functionOf(node: ts.Node | undefined): ts.FunctionLikeDeclaration | undefined {
  if (!node) return undefined
  if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node
  if (ts.isVariableDeclaration(node)) return functionOf(node.initializer)
  if (ts.isExportAssignment(node)) return functionOf(node.expression)
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return functionOf(node.expression)
  if (ts.isCallExpression(node) && /^(?:React\.)?(?:memo|forwardRef)$/.test(node.expression.getText())) return functionOf(node.arguments[0])
  return undefined
}

/** Top-level declaration name for a declaration node, or undefined when it is nested. */
function topLevelName(node: ts.Node): string | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && ts.isSourceFile(node.parent)) {
    return node.name?.text ?? 'default'
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ts.isVariableStatement(node.parent.parent) && ts.isSourceFile(node.parent.parent.parent)) {
    return node.name.text
  }
  if (ts.isExportAssignment(node) && ts.isSourceFile(node.parent)) return 'default'
}

function isCreateContext(node: ts.Node | undefined): node is ts.VariableDeclaration {
  return Boolean(node && ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(unwrapExpression(node.initializer))
    && /^(?:React\.)?createContext$/.test((unwrapExpression(node.initializer) as ts.CallExpression).expression.getText()))
}

function accessPath(node: ts.Expression): string[] | null {
  node = unwrapExpression(node)
  if (ts.isIdentifier(node)) return [node.text]
  if (ts.isPropertyAccessExpression(node)) {
    const head = accessPath(node.expression)
    return head && [...head, node.name.text]
  }
  return null
}

function hasAncestor(node: ts.Node, stop: ts.Node, test: (node: ts.Node, child: ts.Node) => boolean): boolean {
  let child = node
  for (let current = node.parent; current && current !== stop; child = current, current = current.parent) {
    if (test(current, child)) return true
  }
  return false
}

function collapse(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

/** First visible text of a JSX subtree: literal text, string expressions and aria-labels. */
function jsxText(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined
  let text = ''
  const visit = (current: ts.Node) => {
    if (text.length > 80) return
    if (ts.isJsxText(current)) text += ' ' + current.text
    else if (ts.isJsxExpression(current) && current.expression && ts.isStringLiteralLike(current.expression)) text += ' ' + current.expression.text
    else ts.forEachChild(current, visit)
  }
  visit(node)
  return collapse(text) || undefined
}

function attribute(element: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return element.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText() === name)
}

function openingOf(node: ts.Node): ts.JsxOpeningLikeElement | undefined {
  if (ts.isJsxElement(node)) return node.openingElement
  if (ts.isJsxSelfClosingElement(node)) return node
}

/** Describe how a user would find an element: role and accessible name, or text. */
function targetOf(node: ts.JsxElement | ts.JsxSelfClosingElement): Target {
  const opening = openingOf(node)!
  const tag = opening.tagName.getText()
  const label = attribute(opening, 'aria-label')?.initializer
  const name = (label && ts.isStringLiteral(label) ? label.text : undefined) ?? jsxText(node)
  const roleAttr = attribute(opening, 'role')?.initializer
  const explicit = roleAttr && ts.isStringLiteral(roleAttr) ? roleAttr.text : undefined
  const role = (explicit ?? (/^(?:button|Button)$/.test(tag) || /Button$/.test(tag) ? 'button' : /^(?:a|Link)$/.test(tag) ? 'link' : undefined)) as Target['role']
  return role ? { role, name } : { text: name }
}

/** JSX branches selected by conditions on a binding: `x ? A : B`, `x && A`, `if (x) return A`. */
function guardedJsx(body: ts.Node, test: (condition: ts.Expression) => boolean | 'negated'): { node: ts.Node; when: boolean }[] {
  const found: { node: ts.Node; when: boolean }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isConditionalExpression(node)) {
      const hit = test(node.condition)
      if (hit) {
        found.push({ node: node.whenTrue, when: hit !== 'negated' })
        found.push({ node: node.whenFalse, when: hit === 'negated' })
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const hit = test(node.left)
      if (hit) found.push({ node: node.right, when: hit !== 'negated' })
    } else if (ts.isIfStatement(node)) {
      const hit = test(node.expression)
      const returned = ts.isReturnStatement(node.thenStatement) ? node.thenStatement.expression
        : ts.isBlock(node.thenStatement) ? node.thenStatement.statements.find(ts.isReturnStatement)?.expression : undefined
      if (hit && returned) found.push({ node: returned, when: hit !== 'negated' })
    }
    ts.forEachChild(node, visit)
  }
  visit(body)
  return found
}

function mentions(condition: ts.Expression, name: string): boolean | 'negated' {
  const node = unwrapExpression(condition)
  if (ts.isIdentifier(node) && node.text === name) return true
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = mentions(node.operand, name)
    return inner === true ? 'negated' : inner === 'negated' ? true : false
  }
  return false
}

export function analyzeFile(sf: ts.SourceFile, checker: ts.TypeChecker, file: string): FileAnalysis {
  const root = sf.fileName.slice(0, sf.fileName.length - file.length - 1)
  const staticOptions: StaticOptions = { checker, root }
  const result: FileAnalysis = {
    file, useClient: directive(sf, 'use client'), useServer: directive(sf, 'use server'),
    sideEffectImports: [], decls: {}, components: [], usages: [], contexts: [],
  }
  const idOf = (fileName: string, name: string) => fileName + '#' + name

  /** Project declaration id, or the external module specifier, for an identifier. */
  const resolve = (node: ts.Node): { id?: string; declaration?: ts.Node; external?: string } | undefined => {
    const symbol = checker.getSymbolAtLocation(node)
    if (!symbol) return undefined
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declaration = target.valueDeclaration ?? target.declarations?.[0]
    const owner = declaration && projectFile(root, declaration.getSourceFile().fileName)
    if (declaration && owner) {
      const name = topLevelName(declaration)
      return name ? { id: idOf(owner, name), declaration } : undefined
    }
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const specifier = importSpecifier(checker, symbol)
      if (specifier && !specifier.startsWith('.')) return { external: specifier, declaration }
    }
  }

  const networkSite = (node: ts.Node): NetworkSite | undefined => {
    const location = { file, line: lineOf(node) }
    if (ts.isNewExpression(node)) {
      const name = node.expression.getText()
      const kind = name === 'WebSocket' ? 'websocket' : name === 'EventSource' ? 'eventsource' : name === 'XMLHttpRequest' ? 'xhr' : undefined
      if (kind) return { ...location, kind, method: 'GET', url: kind === 'xhr' ? null : urlPattern(node.arguments?.[0], staticOptions) }
      return undefined
    }
    if (!ts.isCallExpression(node)) return undefined
    const callee = node.expression.getText()
    if (/^(?:window\.|globalThis\.|self\.)?fetch$/.test(callee)) {
      const init = node.arguments[1] && unwrapExpression(node.arguments[1])
      const method = init && ts.isObjectLiteralExpression(init)
        ? init.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === 'method') : undefined
      const value = method && staticValue(method.initializer, staticOptions)
      return { ...location, kind: 'fetch', method: typeof value === 'string' ? value.toUpperCase() : 'GET', url: urlPattern(node.arguments[0], staticOptions) }
    }
    if (callee === 'navigator.sendBeacon') return { ...location, kind: 'beacon', method: 'POST', url: urlPattern(node.arguments[0], staticOptions) }
    const head = ts.isPropertyAccessExpression(node.expression) ? node.expression.expression : node.expression
    if (!ts.isIdentifier(head)) return undefined
    const external = resolve(head)?.external
    const kind = external === 'axios' || external === 'redaxios' ? 'axios' : external === 'ky' || external === 'ofetch' ? 'ky' : undefined
    if (!kind) return undefined
    const verb = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : 'get'
    return { ...location, kind, method: /^(?:get|post|put|patch|delete|head)$/i.test(verb) ? verb.toUpperCase() : 'GET', url: urlPattern(node.arguments[0], staticOptions) }
  }

  // --- Declarations -----------------------------------------------------------
  const declare = (name: string, node: ts.Node) => {
    const fn = functionOf(node)
    let async = Boolean(fn && ts.getModifiers(fn)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword))
    if (fn && !async) {
      const signature = checker.getSignatureFromDeclaration(fn)
      async = Boolean(signature && promisedType(checker, signature.getReturnType()))
    }
    const info: DeclInfo = { id: idOf(file, name), file, name, line: lineOf(node), async, refs: [], external: [], network: [], contextUse: [], provides: [] }
    const seen = new Set<string>()
    const visit = (current: ts.Node) => {
      if (ts.isIdentifier(current)) {
        const parent = current.parent
        const render = (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) && parent.tagName === current
        const target = resolve(current)
        if (target?.id && target.id !== info.id) {
          const key = target.id + (render ? '!' : '')
          if (!seen.has(key)) { seen.add(key); info.refs.push({ id: target.id, line: lineOf(current), render }) }
          const providerTag = ts.isPropertyAccessExpression(parent) && parent.expression === current && parent.name.text === 'Provider'
            && (ts.isJsxOpeningElement(parent.parent) || ts.isJsxSelfClosingElement(parent.parent))
          if ((providerTag || render) && isCreateContext(target.declaration)) info.provides.push({ id: target.id, line: lineOf(current) })
        } else if (target?.external && !seen.has('ext:' + target.external)) {
          seen.add('ext:' + target.external)
          info.external.push({ specifier: target.external, line: lineOf(current) })
        }
      }
      if (ts.isCallExpression(current) && /^(?:React\.)?(?:useContext|use)$/.test(current.expression.getText()) && current.arguments[0]) {
        const target = resolve(unwrapExpression(current.arguments[0]))
        if (target?.id && isCreateContext(target.declaration)) info.contextUse.push({ id: target.id, line: lineOf(current) })
      }
      const site = networkSite(current)
      if (site) info.network.push(site)
      ts.forEachChild(current, visit)
    }
    visit(node)
    result.decls[name] = info
  }
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && !statement.importClause && ts.isStringLiteral(statement.moduleSpecifier)) {
      result.sideEffectImports.push({ specifier: statement.moduleSpecifier.text, line: lineOf(statement) })
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) declare(topLevelName(statement)!, statement)
    else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) declare(declaration.name.text, declaration)
    } else if (ts.isExportAssignment(statement)) declare('default', statement)
  }

  // --- Contexts ---------------------------------------------------------------
  const moduleSymbol = checker.getSymbolAtLocation(sf)
  const exports = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []
  const exportedDeclarations = new Set(exports.flatMap(symbol => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return target.declarations ?? []
  }))
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!isCreateContext(declaration) || !ts.isIdentifier(declaration.name)) continue
      const call = unwrapExpression(declaration.initializer!) as ts.CallExpression
      const contextType = checker.getTypeAtLocation(declaration.name)
      const valueType = call.typeArguments?.[0] ? checker.getTypeFromTypeNode(call.typeArguments[0])
        : checker.getTypeArguments(contextType as ts.TypeReference)[0] ?? (call.arguments[0] ? checker.getTypeAtLocation(call.arguments[0]) : undefined)
      const defaultValue = call.arguments[0] ? staticValue(call.arguments[0], staticOptions) : new Raw('undefined', null)
      result.contexts.push({
        id: idOf(file, declaration.name.text), name: declaration.name.text, file, line: lineOf(declaration),
        exported: exportedDeclarations.has(declaration), defaultValue,
        scenarios: valueType ? contextScenarios(checker, valueType, declaration.name.text) : [],
      })
    }
  }

  // --- Components -------------------------------------------------------------
  if (!result.useServer && moduleSymbol) {
    for (const symbol of exports) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
      const declaration = target.valueDeclaration
      if (!declaration || declaration.getSourceFile() !== sf) continue
      const exported = symbol.name
      const name = exported === 'default' ? target.name : exported
      if (exported !== 'default' && name !== 'default' && !/^[A-Z][\w$]*$/.test(name)) continue
      const signature = checker.getTypeOfSymbolAtLocation(target, declaration).getCallSignatures()[0]
      if (!signature) continue
      const returnType = signature.getReturnType()
      const promised = promisedType(checker, returnType)
      const returns = checker.typeToString(promised ?? returnType)
      if (exported !== 'default' && !/Element|ReactNode|any|null/.test(returns)) continue
      const fn = functionOf(declaration) ?? functionOf(declaration.parent)
      let top: ts.Node = declaration
      while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent
      const declName = ts.isVariableStatement(top) ? (top.declarationList.declarations.find(d => d === declaration || d.initializer && d.initializer.pos <= declaration.pos && declaration.end <= d.initializer.end)?.name.getText()) : topLevelName(top)
      result.components.push(componentInfo({
        checker, staticOptions, file, exported, name, fn, signature, declaration,
        async: Boolean(promised), decl: idOf(file, declName ?? name), resolve,
      }))
    }
  }

  // --- Context module (for test adapters) -------------------------------------
  if (result.contexts.length) {
    const entries: ContextModule['exports'] = []
    let reason: string | undefined
    for (const symbol of exports) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
      if (!(target.flags & ts.SymbolFlags.Value)) continue
      const declaration = target.valueDeclaration
      const context = result.contexts.find(item => declaration && ts.isVariableDeclaration(declaration) && item.name === declaration.name.getText() && declaration.getSourceFile() === sf)
      if (context) { entries.push({ name: symbol.name, kind: 'context', context: context.id }); continue }
      const component = result.components.find(item => item.exported === symbol.name)
      if (component && component.kind !== 'visual') { entries.push({ name: symbol.name, kind: 'provider' }); continue }
      const hook = /^use[A-Z]/.test(symbol.name) ? hookContext(functionOf(declaration), result.contexts, resolve) : undefined
      if (hook) { entries.push({ name: symbol.name, kind: 'hook', context: hook }); continue }
      reason ??= `exports ${symbol.name}, which is not a context, provider or context hook`
    }
    if (!reason && !entries.some(entry => entry.kind === 'hook')) reason = 'exports no hook that returns the context value'
    result.contextModule = { mirrorable: !reason, reason, exports: entries }
  }

  // --- JSX usages of project components ----------------------------------------
  if (!/^(?:src\/)?\.?atelier\//.test(file)) collectUsages(sf, checker, file, root, staticOptions, result.usages)
  return result
}

function contextScenarios(checker: ts.TypeChecker, type: ts.Type, name: string): ContextDecl['scenarios'] {
  const value = checker.getNonNullableType(type)
  if (!(value.flags & ts.TypeFlags.Object) || value.getCallSignatures().length) return []
  const context = synthesisContext(undefined, 240)
  const base = synthesize(checker, value, name.replace(/Context$/, '').toLowerCase() || 'value', context)
  if (!isPlainObject(base)) return []
  const fields = value.getProperties()
  const flag = fields.find(field => loadingField.test(field.name) && checker.getTypeOfSymbol(field).flags & ts.TypeFlags.BooleanLike)
  const nullable = fields.filter(field => {
    const fieldType = checker.getTypeOfSymbol(field)
    const object = checker.getNonNullableType(fieldType)
    return fieldType !== object && object.flags & ts.TypeFlags.Object && !object.getCallSignatures().length
  }).slice(0, 2)
  const ready: LitObject = { ...base }
  const settled = flag && !/ready/i.test(flag.name) ? false : true
  if (flag) ready[flag.name] = settled
  const scenarios: ContextDecl['scenarios'] = []
  if (flag) {
    const loading: LitObject = { ...ready, [flag.name]: !settled }
    for (const field of nullable) loading[field.name] = null
    scenarios.push({ key: 'loading', description: `${name} is still loading (${flag.name}: ${!settled}).`, value: loading })
  }
  for (const field of nullable) {
    const absent: LitObject = { ...ready, [field.name]: null }
    if (userField.test(field.name)) {
      scenarios.push({ key: 'anonymous', description: `${name} has no ${field.name} (signed out).`, value: absent })
      scenarios.push({ key: 'authenticated', description: `${name} has a synthetic ${field.name}.`, value: ready })
    } else {
      scenarios.push({ key: 'no-' + field.name, description: `${name} has no ${field.name}.`, value: absent })
      scenarios.push({ key: 'with-' + field.name, description: `${name} has a synthetic ${field.name}.`, value: ready })
    }
  }
  if (!scenarios.length) scenarios.push({ key: 'ready', description: `${name} with a synthetic value.`, value: ready })
  const unique = new Map(scenarios.map(item => [item.key, item]))
  return [...unique.values()]
}

/** Context id when a hook only returns `useContext(Ctx)` (optionally guarded by a throw). */
function hookContext(fn: ts.FunctionLikeDeclaration | undefined, contexts: ContextDecl[], resolve: (node: ts.Node) => { id?: string } | undefined): string | undefined {
  if (!fn?.body) return undefined
  const contextOf = (expression: ts.Expression | undefined): string | undefined => {
    if (!expression) return undefined
    const node = unwrapExpression(expression)
    if (!ts.isCallExpression(node) || !/^(?:React\.)?(?:useContext|use)$/.test(node.expression.getText()) || !node.arguments[0]) return undefined
    const id = resolve(unwrapExpression(node.arguments[0]))?.id
    return contexts.some(context => context.id === id) ? id : undefined
  }
  if (!ts.isBlock(fn.body)) return contextOf(fn.body)
  const statements = fn.body.statements
  const last = statements[statements.length - 1]
  if (!last || !ts.isReturnStatement(last)) return undefined
  const direct = contextOf(last.expression)
  if (direct) return statements.length === 1 ? direct : undefined
  const returned = last.expression && unwrapExpression(last.expression)
  if (!returned || !ts.isIdentifier(returned)) return undefined
  let found: string | undefined
  for (const statement of statements.slice(0, -1)) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === returned.text) found = contextOf(declaration.initializer)
        else return undefined
      }
    } else if (!(ts.isIfStatement(statement) && ts.isThrowStatement(ts.isBlock(statement.thenStatement) ? statement.thenStatement.statements[0] ?? statement : statement.thenStatement))) {
      return undefined
    }
  }
  return found
}

interface ComponentInput {
  checker: ts.TypeChecker
  staticOptions: StaticOptions
  file: string
  exported: string
  name: string
  fn: ts.FunctionLikeDeclaration | undefined
  signature: ts.Signature
  declaration: ts.Declaration
  async: boolean
  decl: string
  resolve: (node: ts.Node) => { id?: string; declaration?: ts.Node; external?: string } | undefined
}

function componentInfo(input: ComponentInput): ComponentInfo {
  const { checker, fn, file, signature, declaration } = input
  const info: ComponentInfo = {
    id: file + '#' + input.exported, file, exported: input.exported, name: input.name, decl: input.decl,
    line: lineOf(declaration), async: input.async, kind: 'visual', kindReason: 'renders its own elements',
    branches: [{ props: [] }], defaults: {}, children: { accepted: false, required: false, forwarded: false },
    acceptsAriaLabel: false, media: [], guards: [], local: [],
  }
  // Prop bindings: destructured names and the props identifier.
  const bindings = new Map<string, string>()
  let propsName: string | undefined
  const parameter = fn?.parameters[0]
  if (parameter && ts.isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      if (!ts.isIdentifier(element.name)) continue
      if (element.dotDotDotToken) { propsName = element.name.text; continue }
      const prop = element.propertyName ? element.propertyName.getText() : element.name.text
      bindings.set(element.name.text, prop)
      const value = element.initializer && staticValue(element.initializer, input.staticOptions)
      if (value !== undefined) info.defaults[prop] = value
    }
  } else if (parameter && ts.isIdentifier(parameter.name)) propsName = parameter.name.text
  const propPath = (expression: ts.Expression): { prop: string; path: string[] } | undefined => {
    const path = accessPath(expression)
    if (!path) return undefined
    if (bindings.has(path[0])) return { prop: bindings.get(path[0])!, path: path.slice(1) }
    if (path[0] === propsName && path.length > 1) return { prop: path[1], path: path.slice(2) }
  }
  const body = fn?.body

  // Media roles by data flow: which props end up in src, poster or href.
  if (body) {
    const visit = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        const attr = node.name.getText()
        const opening = node.parent.parent as ts.JsxOpeningLikeElement
        const tag = opening.tagName.getText()
        const parentTag = ts.isJsxOpeningElement(opening) && ts.isJsxElement(opening.parent.parent) ? opening.parent.parent.openingElement.tagName.getText() : ''
        let role: MediaRole | undefined
        if (attr === 'poster') role = 'image'
        else if (attr === 'src' || attr === 'srcSet') {
          role = tag === 'video' || (tag === 'source' && parentTag === 'video') ? 'video' : tag === 'audio' || (tag === 'source' && parentTag === 'audio') ? 'audio'
            : /^(?:img|Image|source|picture)$/.test(tag) || /Image$/.test(tag) ? 'image' : undefined
        } else if (attr === 'href' && /^(?:a|Link|link)$/.test(tag)) role = 'link'
        if (role) recordMedia(node.initializer.expression, role, lineOf(node))
      }
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'backgroundImage') recordMedia(node.initializer, 'image', lineOf(node))
      ts.forEachChild(node, visit)
    }
    const recordMedia = (expression: ts.Expression, role: MediaRole, line: number) => {
      const node = unwrapExpression(expression)
      let target = propPath(node)
      let prefix = ''
      let suffix = ''
      if (!target && ts.isTemplateExpression(node) && node.templateSpans.length === 1) {
        target = propPath(node.templateSpans[0].expression)
        prefix = node.head.text
        suffix = node.templateSpans[0].literal.text
      }
      if (!target && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && ts.isStringLiteralLike(node.right)) {
        target = propPath(node.left)
        suffix = node.right.text
      }
      if (!target) return
      if (/^url\(/.test(prefix)) { prefix = prefix.slice(4); suffix = suffix.replace(/\)$/, '') }
      if (/\.(?:mp4|webm|mov|m3u8)$/i.test(suffix)) role = 'video'
      else if (/\.(?:jpe?g|png|gif|webp|avif|svg)$/i.test(suffix)) role = 'image'
      info.media.push({ prop: target.prop, path: target.path.join('.'), role, prefix, suffix, line })
    }
    visit(body)
  }

  // Props, per union member when the props type is a union of objects.
  if (parameter) {
    const type = checker.getTypeOfSymbolAtLocation(signature.parameters[0], declaration)
    const base = checker.getNonNullableType(type)
    const members = base.isUnion() && base.types.every(member => member.flags & ts.TypeFlags.Object || member.isIntersection()) ? base.types : [base]
    const discriminant = members.length > 1 ? members[0].getProperties().map(p => p.name).find(name => members.every(member => {
      const property = member.getProperty(name)
      const propertyType = property && checker.getTypeOfSymbol(property)
      return propertyType && (propertyType.isStringLiteral() || propertyType.isNumberLiteral() || propertyType.flags & ts.TypeFlags.BooleanLiteral)
    })) : undefined
    info.acceptsAriaLabel = Boolean(base.getProperty('aria-label') ?? members.some(member => member.getProperty('aria-label')))
    info.branches = members.map(member => {
      const props: PropInfo[] = []
      for (const property of member.getProperties()) {
        if (!/^[a-zA-Z_][\w-]*$/.test(property.name) || ['key', 'ref', '__proto__', 'dangerouslySetInnerHTML'].includes(property.name)) continue
        const optional = Boolean(property.flags & ts.SymbolFlags.Optional)
        const inherited = Boolean(property.declarations?.length && property.declarations.every(item => item.getSourceFile().fileName.includes('/node_modules/')))
        if (inherited && optional && !keptInherited.has(property.name)) continue
        const raw = checker.getTypeOfSymbolAtLocation(property, declaration)
        const propType = checker.getNonNullableType(raw)
        if (property.name === 'children') {
          info.children.accepted = true
          info.children.required = !optional
        }
        const literals = (propType.isUnion() ? propType.types : [propType]).filter(t => t.isStringLiteral() || t.isNumberLiteral()) as ts.LiteralType[]
        const options = propType.flags & ts.TypeFlags.BooleanLike ? [] : literals.map(t => t.value as string | number)
        const kind: PropInfo['kind'] = isUnresolvedType(propType) ? 'any'
          : propType.flags & ts.TypeFlags.BooleanLike ? 'boolean'
            : options.length && options.length === (propType.isUnion() ? propType.types.length : 1) ? 'enum'
              : propType.getCallSignatures().length ? 'function'
                : propType.flags & ts.TypeFlags.StringLike ? 'string'
                  : propType.flags & ts.TypeFlags.NumberLike ? 'number'
                    : /ReactNode|ReactElement|Element/.test(checker.typeToString(propType)) ? 'node' : 'data'
        const roles = new Map(info.media.filter(use => use.prop === property.name).map(use => [use.path, use]))
        const context = synthesisContext(roles)
        const sample = property.name === 'children' ? null : synthesize(checker, raw, property.name, context)
        props.push({ name: property.name, optional, inherited, kind, options: kind === 'enum' ? options : [], sample, truncated: context.truncated })
      }
      const discriminantProperty = discriminant ? member.getProperty(discriminant) : undefined
      const discriminantType = discriminantProperty && checker.getTypeOfSymbol(discriminantProperty)
      const value = discriminantType && (discriminantType.isStringLiteral() || discriminantType.isNumberLiteral() ? discriminantType.value as string | number
        : checker.typeToString(discriminantType) === 'true')
      return { props, ...(discriminant && value !== undefined ? { discriminant: { name: discriminant, value } } : {}) }
    })
  }
  if (!body) return info

  // Children forwarding and non-visual classification from returned JSX.
  const isChildren = (expression: ts.Expression | undefined) => {
    if (!expression) return false
    const target = propPath(expression)
    return Boolean(target && target.prop === 'children' && !target.path.length)
  }
  const visitChildren = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && isChildren(node.expression)) info.children.forwarded = true
    ts.forEachChild(node, visitChildren)
  }
  visitChildren(body)
  const returned: ts.Expression[] = []
  if (!ts.isBlock(body)) returned.push(body)
  else {
    const collect = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return
      if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression)
      ts.forEachChild(node, collect)
    }
    collect(body)
  }
  let usesContextProvider = false
  const shape = (input: ts.Expression): 'empty' | 'children' | 'wrapper' | 'visual' => {
    const node = unwrapExpression(input)
    if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(node) && node.text === 'undefined')) return 'empty'
    if (isChildren(node)) return 'children'
    if (ts.isConditionalExpression(node)) {
      const shapes = [shape(node.whenTrue), shape(node.whenFalse)]
      return shapes.includes('visual') ? 'visual' : shapes.includes('wrapper') ? 'wrapper' : shapes.includes('children') ? 'children' : 'empty'
    }
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
    if (ts.isJsxFragment(node) || opening) {
      if (opening) {
        const tag = opening.tagName
        const head = ts.isPropertyAccessExpression(tag) ? tag.expression : tag
        const symbol = ts.isIdentifier(head) ? checker.getSymbolAtLocation(head) : undefined
        const target = symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration
        const provider = isCreateContext(target) && (ts.isPropertyAccessExpression(tag) ? tag.name.text === 'Provider' : true)
        const named = /(?:Provider|Fragment)$/.test(tag.getText())
        if (!provider && !named) return 'visual'
        if (provider) usesContextProvider = true
      }
      const children = ts.isJsxFragment(node) ? node.children : ts.isJsxElement(node) ? node.children : ts.factory.createNodeArray<ts.JsxChild>()
      for (const child of children) {
        if (ts.isJsxText(child) && !child.text.trim()) continue
        if (ts.isJsxExpression(child) && (!child.expression || isChildren(child.expression))) continue
        if ((ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) && shape(child) !== 'visual') continue
        return 'visual'
      }
      return 'wrapper'
    }
    return 'visual'
  }
  const shapes = returned.map(shape)
  if (shapes.length && !shapes.includes('visual')) {
    const provider = usesContextProvider || /Provider$/.test(info.name)
    info.kind = provider ? 'provider' : 'controller'
    info.kindReason = usesContextProvider ? 'renders a context provider around its children only'
      : shapes.every(item => item === 'empty') ? 'renders nothing' : 'renders only its children'
  }

  if (!ts.isBlock(body)) return info

  // Early-return guards on boolean props: later props only matter when the guard passes.
  const statements = body.statements
  statements.forEach((statement, index) => {
    if (!ts.isIfStatement(statement)) return
    const exits = ts.isReturnStatement(statement.thenStatement) || (ts.isBlock(statement.thenStatement) && statement.thenStatement.statements.some(ts.isReturnStatement))
    if (!exits) return
    const condition = unwrapExpression(statement.expression)
    const negated = ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken
    const target = propPath(negated ? (condition as ts.PrefixUnaryExpression).operand : condition)
    if (!target || target.path.length) return
    const after = new Set<string>()
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        const used = propPath(node)
        if (used && used.prop !== target.prop) after.add(used.prop)
      }
      ts.forEachChild(node, visit)
    }
    for (const later of statements.slice(index + 1)) visit(later)
    info.guards.push({ prop: target.prop, pass: negated, line: lineOf(statement), after: [...after].sort() })
  })

  // Local React state: unions and toggles changed by a click, and fetch-on-mount.
  const states = new Map<string, { setter: string; initial: Lit | undefined; node: ts.VariableDeclaration; values: (string | boolean)[] }>()
  for (const statement of statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer && unwrapExpression(declaration.initializer)
      if (!init || !ts.isCallExpression(init) || !/^(?:React\.)?useState$/.test(init.expression.getText())) continue
      if (!ts.isArrayBindingPattern(declaration.name)) continue
      const [value, setter] = declaration.name.elements
      if (!value || !setter || !ts.isBindingElement(value) || !ts.isBindingElement(setter) || !ts.isIdentifier(value.name) || !ts.isIdentifier(setter.name)) continue
      const stateType = checker.getNonNullableType(checker.getTypeAtLocation(value.name))
      const literals = stateType.isUnion() && stateType.types.every(t => t.isStringLiteral()) ? stateType.types.map(t => (t as ts.StringLiteralType).value) : []
      const initial = init.arguments[0] ? staticValue(init.arguments[0], input.staticOptions) : undefined
      const values = literals.length ? literals : stateType.flags & ts.TypeFlags.BooleanLike ? [true, false] : []
      states.set(value.name.text, { setter: setter.name.text, initial, node: declaration, values })
    }
  }
  const setters = new Map([...states].map(([name, state]) => [state.setter, name]))
  for (const [name, state] of states) {
    const local: LocalState = { name, setter: state.setter, line: lineOf(state.node), values: [] }
    for (const value of state.values) {
      if (value === state.initial || (typeof value === 'boolean' && value !== true) || (typeof value === 'boolean' && state.initial !== false)) continue
      const clickable = findClick(body, element => {
        let match = false
        const visit = (node: ts.Node) => {
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === state.setter) {
            const arg = node.arguments[0] && unwrapExpression(node.arguments[0])
            if (typeof value === 'string' && arg && ts.isStringLiteralLike(arg) && arg.text === value) match = true
            if (value === true && arg && (arg.kind === ts.SyntaxKind.TrueKeyword || /^!/.test(arg.getText()) || ts.isArrowFunction(arg))) match = true
          }
          ts.forEachChild(node, visit)
        }
        visit(element)
        return match
      })
      if (!clickable) continue
      const branches = guardedJsx(body, condition => {
        const node = unwrapExpression(condition)
        if (typeof value === 'boolean') return mentions(node, name)
        if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind)) {
          const literal = ts.isStringLiteralLike(node.right) ? node.right.text : ts.isStringLiteralLike(node.left) ? node.left.text : undefined
          const subject = ts.isStringLiteralLike(node.right) ? node.left : node.right
          if (!ts.isIdentifier(subject) || subject.text !== name || literal === undefined) return false
          if (literal === value) return true
          return state.values.length === 2 ? 'negated' : false
        }
        return false
      })
      const shown = branches.find(branch => branch.when)
      local.values.push({ value, step: targetOf(clickable), expect: jsxText(shown?.node) })
    }
    if (local.values.length) info.local.push(local)
  }
  const fetch = fetchPattern(body, statements, states, setters, input)
  if (fetch) {
    info.fetch = fetch
    // Fetch-driven state is scenario data, not a click-driven local state.
    const owned = new Set([fetch.loading?.name, fetch.error?.name, fetch.data?.name].filter(Boolean))
    info.local = info.local.filter(local => !owned.has(local.name))
  }
  return info
}

function findClick(body: ts.Node, test: (handler: ts.Node) => boolean): ts.JsxElement | ts.JsxSelfClosingElement | undefined {
  let found: ts.JsxElement | ts.JsxSelfClosingElement | undefined
  const visit = (node: ts.Node, inCollection: boolean) => {
    if (found) return
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map') {
      ts.forEachChild(node, child => visit(child, true))
      return
    }
    const opening = openingOf(node)
    const handler = opening && attribute(opening, 'onClick')?.initializer
    if (!inCollection && handler && test(handler)) found = node as ts.JsxElement | ts.JsxSelfClosingElement
    ts.forEachChild(node, child => visit(child, inCollection))
  }
  visit(body, false)
  return found
}

function fetchPattern(
  body: ts.Block,
  statements: ts.NodeArray<ts.Statement>,
  states: Map<string, { setter: string; initial: Lit | undefined; node: ts.VariableDeclaration }>,
  setters: Map<string, string>,
  input: ComponentInput,
): FetchPattern | undefined {
  const { checker } = input
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue
    const call = statement.expression
    if (!/^(?:React\.)?use(?:Layout)?Effect$/.test(call.expression.getText())) continue
    const effect = call.arguments[0]
    if (!effect || !(ts.isArrowFunction(effect) || ts.isFunctionExpression(effect))) continue
    const sites: NetworkSite[] = []
    const calls = new Set<string>()
    const roles = new Map<string, { role: 'data' | 'error' | 'settle'; node: ts.Node }>()
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText()
        if (/^(?:window\.|globalThis\.)?fetch$/.test(callee)) {
          const init = node.arguments[1] && unwrapExpression(node.arguments[1])
          const methodProperty = init && ts.isObjectLiteralExpression(init) ? init.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === 'method') : undefined
          const method = methodProperty && staticValue(methodProperty.initializer, input.staticOptions)
          sites.push({ file: input.file, line: lineOf(node), kind: 'fetch', method: typeof method === 'string' ? method.toUpperCase() : 'GET', url: urlPattern(node.arguments[0], input.staticOptions) })
        } else {
          const head = ts.isPropertyAccessExpression(node.expression) ? node.expression.expression : node.expression
          const target = ts.isIdentifier(head) || ts.isIdentifier(node.expression) ? input.resolve(ts.isIdentifier(node.expression) ? node.expression : head) : undefined
          if (target?.id) calls.add(target.id)
          if (target?.external && /^(?:axios|redaxios|ky|ofetch)$/.test(target.external)) {
            const verb = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text.toUpperCase() : 'GET'
            sites.push({ file: input.file, line: lineOf(node), kind: target.external === 'ky' || target.external === 'ofetch' ? 'ky' : 'axios', method: /^(?:GET|POST|PUT|PATCH|DELETE)$/.test(verb) ? verb : 'GET', url: urlPattern(node.arguments[0], input.staticOptions) })
          }
        }
      }
      if (ts.isIdentifier(node) && setters.has(node.text)) {
        const callNode = ts.isCallExpression(node.parent) && node.parent.expression === node ? node.parent : undefined
        const arg = callNode?.arguments[0] && unwrapExpression(callNode.arguments[0])
        const state = states.get(setters.get(node.text)!)!
        let role: 'data' | 'error' | 'settle' | undefined
        if (arg && arg.kind === ts.SyntaxKind.FalseKeyword && state.initial === true) role = 'settle'
        else if (arg && (arg.kind === ts.SyntaxKind.TrueKeyword || arg.kind === ts.SyntaxKind.FalseKeyword || arg.kind === ts.SyntaxKind.NullKeyword)) role = undefined
        else if (hasAncestor(node, effect, (current, child) => ts.isCatchClause(current) || (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression) && current.expression.name.text === 'catch' && current.arguments.includes(child as ts.Expression)))) role = 'error'
        else if (hasAncestor(node, effect, (current, child) => (ts.isTryStatement(current) && current.finallyBlock === child) || (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression) && current.expression.name.text === 'finally' && current.arguments.includes(child as ts.Expression)))) role = 'settle'
        else role = 'data'
        if (role && !roles.has(node.text)) roles.set(node.text, { role, node })
      }
      ts.forEachChild(node, visit)
    }
    visit(effect.body)
    if (!sites.length && !calls.size) continue
    const byRole = (role: 'data' | 'error' | 'settle') => [...roles].find(([, item]) => item.role === role)
    const loadingSetter = byRole('settle')?.[0]
    const errorSetter = byRole('error')?.[0]
    const dataEntry = [...roles].find(([setter, item]) => item.role === 'data' && !(typeof states.get(setters.get(setter)!)!.initial === 'boolean'))
    if (!loadingSetter && !errorSetter && !dataEntry) continue
    const pattern: FetchPattern = { line: lineOf(statement), sites, calls: [...calls].sort() }
    if (loadingSetter) {
      const name = setters.get(loadingSetter)!
      pattern.loading = { name, text: jsxText(guardedJsx(body, condition => mentions(condition, name)).find(branch => branch.when)?.node) }
    }
    if (errorSetter) {
      const name = setters.get(errorSetter)!
      const shown = guardedJsx(body, condition => mentions(condition, name)).find(branch => branch.when)?.node
      let role: string | undefined
      const findRole = (node: ts.Node) => {
        const opening = openingOf(node)
        const value = opening && attribute(opening, 'role')?.initializer
        if (value && ts.isStringLiteral(value) && !role) role = value.text
        ts.forEachChild(node, findRole)
      }
      if (shown) findRole(shown)
      pattern.error = { name, role, text: jsxText(shown) }
    }
    if (dataEntry) {
      const [setter, entry] = dataEntry
      const name = setters.get(setter)!
      const state = states.get(name)!
      const valueType = checker.getTypeAtLocation((state.node.name as ts.ArrayBindingPattern).elements[0] as ts.BindingElement)
      const sample = synthesize(checker, (valueType as ts.Type), name, synthesisContext())
      // `.then(data => setItems(data.items))` means the response wraps the state value.
      const wrap: string[] = []
      const callNode = ts.isCallExpression(entry.node.parent) ? entry.node.parent : undefined
      const arg = callNode?.arguments[0] && accessPath(callNode.arguments[0])
      if (arg && arg.length > 1) wrap.push(...arg.slice(1))
      const nest = (value: Lit): Lit => wrap.reduceRight<Lit>((inner, key) => ({ [key]: inner }), value)
      const isArray = Array.isArray(sample)
      let itemField: string | undefined
      let select: FetchPattern['select']
      const visitMap = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map'
          && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === name) {
          const callback = node.arguments[0]
          const item = callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callback.parameters[0] && ts.isIdentifier(callback.parameters[0].name) ? callback.parameters[0].name.text : undefined
          if (item && callback) {
            const findField = (current: ts.Node) => {
              if (!itemField && ts.isJsxExpression(current) && !ts.isJsxAttribute(current.parent) && current.expression && ts.isPropertyAccessExpression(current.expression)
                && ts.isIdentifier(current.expression.expression) && current.expression.expression.text === item) itemField = current.expression.name.text
              const opening = openingOf(current)
              const handler = opening && attribute(opening, 'onClick')?.initializer
              if (!select && handler) {
                const findSetter = (inner: ts.Node) => {
                  if (!select && ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && setters.has(inner.expression.text)) {
                    const selected = setters.get(inner.expression.text)!
                    select = { setter: inner.expression.text, name: selected }
                  }
                  ts.forEachChild(inner, findSetter)
                }
                findSetter(handler)
              }
              ts.forEachChild(current, findField)
            }
            findField(callback)
          }
        }
        ts.forEachChild(node, visitMap)
      }
      visitMap(body)
      const selected = select as FetchPattern['select'] | undefined
      if (selected) {
        // A control disabled until the selection exists: `disabled={!selected}`.
        const visitDisabled = (node: ts.Node) => {
          const opening = openingOf(node)
          const disabled = opening && attribute(opening, 'disabled')?.initializer
          if (disabled && ts.isJsxExpression(disabled) && disabled.expression && mentions(disabled.expression, selected.name) === 'negated') {
            selected.enables ??= jsxText(node)
          }
          ts.forEachChild(node, visitDisabled)
        }
        visitDisabled(body)
      }
      pattern.data = { name, ready: nest(sample), empty: isArray ? nest([]) : undefined, itemField }
      pattern.select = selected
      const empty = guardedJsx(body, condition => {
        const text = condition.getText()
        return new RegExp('^!?\\s*' + name + '\\.length(?:\\s*(?:===?|<=?)\\s*[01])?$').test(text)
          ? (/^!/.test(text) || /===?\s*0$|<\s*1$|<=\s*0$/.test(text) ? true : 'negated') : false
      }).find(branch => branch.when)
      pattern.emptyText = jsxText(empty?.node)
    }
    return pattern
  }
}

// --- Usages ---------------------------------------------------------------------

function collectUsages(sf: ts.SourceFile, checker: ts.TypeChecker, file: string, root: string, options: StaticOptions, usages: JsxUsage[]) {
  const exportNames = new Map<ts.Symbol, string | null>()
  const exportOf = (symbol: ts.Symbol, declaration: ts.Declaration): string | undefined => {
    if (exportNames.has(symbol)) return exportNames.get(symbol) ?? undefined
    const moduleSymbol = checker.getSymbolAtLocation(declaration.getSourceFile())
    const name = moduleSymbol && checker.getExportsOfModule(moduleSymbol).find(item => (item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item) === symbol)?.name
    exportNames.set(symbol, name ?? null)
    return name
  }
  /** ImportRef for a component tag: project export or package import. */
  const tagImport = (tag: ts.JsxTagNameExpression): ImportRef | undefined => {
    if (!ts.isIdentifier(tag)) return undefined
    const symbol = checker.getSymbolAtLocation(tag)
    if (!symbol) return undefined
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declaration = target.valueDeclaration ?? target.declarations?.[0]
    const owner = declaration && projectFile(root, declaration.getSourceFile().fileName)
    if (declaration && owner) {
      const name = exportOf(target, declaration)
      return name ? new ImportRef(owner, name, tag.text) : undefined
    }
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const specifier = importSpecifier(checker, symbol)
      const imported = symbol.declarations?.[0]
      const name = imported && ts.isImportSpecifier(imported) ? (imported.propertyName ?? imported.name).text : imported && ts.isImportClause(imported) ? 'default' : undefined
      if (specifier && !specifier.startsWith('.') && name) return new ImportRef(specifier, name, tag.text, false)
    }
  }
  const attributeValue = (initializer: ts.JsxAttribute['initializer'], refs: (line: number) => void): Lit | 'callback' | undefined => {
    if (!initializer) return true
    if (ts.isStringLiteral(initializer)) return initializer.text
    if (ts.isJsxExpression(initializer)) {
      const expression = initializer.expression && unwrapExpression(initializer.expression)
      if (!expression) return undefined
      if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return 'callback'
      if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression) || ts.isJsxFragment(expression)) {
        const nodes = copyJsx(expression)
        return nodes && nodes.length === 1 && typeof nodes[0] !== 'string' ? new Jsx(nodes[0]) : undefined
      }
      const value = staticValue(expression, { ...options, locate: (_, line) => refs(line) })
      if (value !== undefined) return value
      if (checker.getTypeAtLocation(expression).getCallSignatures().length) return 'callback'
    }
    return undefined
  }
  /** Static copy of a JSX subtree; undefined when any part is dynamic. */
  const copyJsx = (node: ts.Node): (string | JsxNode)[] | undefined => {
    if (ts.isJsxText(node)) {
      const text = collapse(node.text)
      return text ? [text] : []
    }
    if (ts.isJsxExpression(node)) {
      if (!node.expression) return []
      const value = staticValue(node.expression, options)
      if (typeof value === 'string' || typeof value === 'number') return [String(value)]
      const inner = unwrapExpression(node.expression)
      if (ts.isJsxElement(inner) || ts.isJsxSelfClosingElement(inner) || ts.isJsxFragment(inner)) return copyJsx(inner)
      return undefined
    }
    if (ts.isJsxFragment(node)) return copyChildren(node.children)
    const opening = openingOf(node)
    if (!opening) return undefined
    const tagText = opening.tagName.getText()
    let importRef: ImportRef | undefined
    if (!/^[a-z]/.test(tagText)) {
      importRef = tagImport(opening.tagName)
      if (!importRef) return undefined
    }
    const attrs: [string, Lit][] = []
    for (const property of opening.attributes.properties) {
      if (!ts.isJsxAttribute(property)) return undefined
      const value = attributeValue(property.initializer, () => {})
      if (value === undefined || value === 'callback') return undefined
      attrs.push([property.name.getText(), value])
    }
    const children = ts.isJsxElement(node) ? copyChildren(node.children) : []
    if (!children) return undefined
    return [{ tag: tagText, import: importRef, attrs, children }]
  }
  const copyChildren = (children: ts.NodeArray<ts.JsxChild>): (string | JsxNode)[] | undefined => {
    const copied: (string | JsxNode)[] = []
    for (const child of children) {
      const value = copyJsx(child)
      if (!value) return undefined
      copied.push(...value)
    }
    return copied
  }
  // Icons count only as direct children: a panel that contains an icon button is not an icon.
  const summarize = (nodes: (string | JsxNode)[], summary: JsxUsage['summary'], top = true) => {
    for (const node of nodes) {
      if (typeof node === 'string') { summary.text = true; continue }
      if (top && node.tag === 'svg') summary.svg = true
      else if (top && (/Icon$/.test(node.tag) || (node.import && iconPackage.test(node.import.from)))) summary.icon = true
      if (node.tag !== 'svg') summarize(node.children, summary, false)
    }
  }

  const visit = (node: ts.Node) => {
    const opening = openingOf(node)
    if (opening && !/^[a-z]/.test(opening.tagName.getText())) {
      const target = tagImport(opening.tagName)
      if (target?.project) {
        const usage: JsxUsage = {
          file, line: lineOf(opening), target: target.from + '#' + target.name, attrs: {}, refs: {}, dynamic: [],
          childrenStatic: true, summary: { text: false, svg: false, icon: false }, complete: true, dev: devFile.test(file),
        }
        for (const property of opening.attributes.properties) {
          if (!ts.isJsxAttribute(property)) { usage.dynamic.push('...'); continue }
          const name = property.name.getText()
          let ref = file + ':' + lineOf(property)
          const value = attributeValue(property.initializer, line => {
            // Constants resolve in their own file; report where the literal lives.
            ref = ref.replace(/:\d+$/, ':' + line)
          })
          if (value === undefined) usage.dynamic.push(name)
          else { usage.attrs[name] = value; usage.refs[name] = ref }
        }
        if (ts.isJsxElement(node)) {
          const children = copyChildren(node.children)
          if (children === undefined) {
            usage.childrenStatic = false
            // Still learn what kind of content consumers pass.
            const probe = (current: ts.Node, top: boolean) => {
              if (ts.isJsxText(current) && current.text.trim()) usage.summary.text = true
              const element = openingOf(current)
              if (top && element?.tagName.getText() === 'svg') usage.summary.svg = true
              else if (top && element && /Icon$/.test(element.tagName.getText())) usage.summary.icon = true
              ts.forEachChild(current, child => probe(child, top && !element))
            }
            node.children.forEach(child => probe(child, true))
          } else if (children.length) {
            usage.children = children
            summarize(children, usage.summary)
          }
        }
        usage.complete = !usage.dynamic.length && usage.childrenStatic
        usages.push(usage)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

export type { JsxNode, Lit } from './literals'
export { Unresolved }
