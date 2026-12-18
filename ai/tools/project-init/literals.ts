import ts from 'typescript'
import path from 'node:path'
import { posix } from '../project-graph/source'

/**
 * Plain data that generation can print as a TypeScript expression and, when it
 * is JSON-safe, serialize into a scenario description. Values are built from
 * types or copied from static source; application code is never evaluated.
 */
export type Lit = null | boolean | number | string | Lit[] | LitObject | Raw | Media | Unresolved | Jsx | ImportRef
export interface LitObject { [key: string]: Lit }

/** Code that has no plain-data form (callbacks, dates, refs). `json` is its serializable stand-in. */
export class Raw {
  constructor(readonly code: string, readonly json: unknown = null) {}
}
/** A URL whose value depends on files in the project (`public/`) or a bundled placeholder. */
export class Media {
  constructor(readonly role: MediaRole, readonly key: string, readonly prefix = '', readonly suffix = '') {}
}
/** A value Atelier cannot build (any, unknown, unresolved imports). */
export class Unresolved {
  constructor(readonly reason: string) {}
}
/** A static JSX tree copied from a usage, or a labelled synthetic composition. */
export class Jsx {
  constructor(readonly node: JsxNode) {}
}
/** A module binding a usage refers to, e.g. `import hero from './hero.png'`. */
export class ImportRef {
  /** `from` is a project file (posix, relative to the root) when `project`, else a package specifier. */
  constructor(readonly from: string, readonly name: string, readonly local: string, readonly project = true) {}
}

export type MediaRole = 'image' | 'video' | 'audio' | 'link'

export interface JsxNode {
  /** Element tag; an empty string is a fragment. */
  tag: string
  /** Set for component tags; intrinsic elements need no import. */
  import?: ImportRef
  attrs: [string, Lit][]
  children: (string | JsxNode)[]
}

export function isPlainObject(value: Lit): value is LitObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

export interface PrintContext {
  /** Local identifier for an imported binding. */
  importName(ref: ImportRef): string
}

const identifierKey = /^[A-Za-z_$][\w$]*$/

export function printLit(value: Lit, context: PrintContext): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '[' + value.map(item => printLit(item, context)).join(', ') + ']'
  if (value instanceof Raw) return value.code
  if (value instanceof Jsx) return printJsx(value.node, context)
  if (value instanceof ImportRef) return context.importName(value)
  if (value instanceof Media) throw new Error('Unresolved media value ' + value.key)
  if (value instanceof Unresolved) throw new Error('Unresolved value: ' + value.reason)
  const entries = Object.entries(value).map(([key, item]) => (identifierKey.test(key) && key !== '__proto__' ? key : JSON.stringify(key)) + ': ' + printLit(item, context))
  return entries.length ? '{ ' + entries.join(', ') + ' }' : '{}'
}

const textSafe = /^[^{}<>&"'\n\r]*$/

export function printJsxAttribute(name: string, value: Lit, context: PrintContext): string {
  if (value === true) return name
  if (typeof value === 'string' && textSafe.test(value)) return name + '=' + JSON.stringify(value)
  return name + '={' + printLit(value, context) + '}'
}

export function printJsxChildren(children: (string | JsxNode)[], context: PrintContext): string {
  return children.map(child => typeof child === 'string'
    ? (/^[^{}<>]+$/.test(child) && child.trim() === child ? child : '{' + JSON.stringify(child) + '}')
    : printJsx(child, context)).join('')
}

export function printJsx(node: JsxNode, context: PrintContext): string {
  if (!node.tag) return '<>' + printJsxChildren(node.children, context) + '</>'
  const tag = node.import ? context.importName(node.import) : node.tag
  const attrs = node.attrs.map(([name, value]) => ' ' + printJsxAttribute(name, value, context)).join('')
  if (!node.children.length) return '<' + tag + attrs + ' />'
  return '<' + tag + attrs + '>' + printJsxChildren(node.children, context) + '</' + tag + '>'
}

/** JSON stand-in for a value, used in scenario descriptions and network responses. */
export function toJson(value: Lit): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(toJson)
  if (value instanceof Raw) return value.json
  if (value instanceof Jsx) return { $jsx: value.node.tag }
  if (value instanceof ImportRef) return { $import: value.from + '#' + value.name }
  if (value instanceof Media) return { $media: value.role }
  if (value instanceof Unresolved) return { $unresolved: value.reason }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toJson(item)]))
}

/** Text a user would see from a value, for assertions. */
export function textOf(value: Lit): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
}

export function mapLit(value: Lit, visit: (value: Lit, path: string[]) => Lit | undefined, at: string[] = []): Lit {
  const replaced = visit(value, at)
  if (replaced !== undefined) return replaced
  if (Array.isArray(value)) return value.map((item, index) => mapLit(item, visit, [...at, String(index)]))
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapLit(item, visit, [...at, key])]))
  if (value instanceof Jsx) return new Jsx(mapJsx(value.node, visit, at))
  return value
}

function mapJsx(node: JsxNode, visit: (value: Lit, path: string[]) => Lit | undefined, at: string[]): JsxNode {
  return {
    ...node,
    attrs: node.attrs.map(([name, value]) => [name, mapLit(value, visit, [...at, name])]),
    children: node.children.map(child => typeof child === 'string' ? child : mapJsx(child, visit, at)),
  }
}

export function someLit(value: Lit, test: (value: Lit) => boolean): boolean {
  let found = false
  mapLit(value, item => { if (test(item)) found = true; return undefined })
  return found
}

// --- Static evaluation -------------------------------------------------------

const mediaFile = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|mov|ogg|mp3|wav)$/i

export interface StaticOptions {
  checker: ts.TypeChecker
  root: string
  /** Called with the file:line that defines a resolved value. */
  locate?: (file: string, line: number) => void
}

export function unwrapExpression(node: ts.Expression): ts.Expression {
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
    || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) node = node.expression
  return node
}

export function projectFile(root: string, fileName: string): string | undefined {
  if (fileName.includes('/node_modules/') || fileName.endsWith('.d.ts')) return undefined
  const relative = posix(path.relative(root, fileName))
  return relative.startsWith('..') || path.isAbsolute(relative) ? undefined : relative
}

/** Module specifier of the import that declares an alias, following re-exports to the last bare specifier. */
export function importSpecifier(checker: ts.TypeChecker, symbol: ts.Symbol): string | undefined {
  let current: ts.Symbol | undefined = symbol
  let found: string | undefined
  for (let guard = 0; current && current.flags & ts.SymbolFlags.Alias && guard < 16; guard++) {
    for (const declaration of current.declarations ?? []) {
      let node: ts.Node | undefined = declaration
      while (node && !ts.isImportDeclaration(node) && !ts.isExportDeclaration(node) && !ts.isSourceFile(node)) node = node.parent
      const specifier = node && (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) ? node.moduleSpecifier : undefined
      if (specifier && ts.isStringLiteralLike(specifier)) found = specifier.text
    }
    current = checker.getImmediateAliasedSymbol(current)
  }
  return found
}

export function staticValue(input: ts.Expression | undefined, options: StaticOptions, seen = new Set<ts.Node>()): Lit | undefined {
  if (!input) return undefined
  const node = unwrapExpression(input)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isArrayLiteralExpression(node)) {
    const items: Lit[] = []
    for (const element of node.elements) {
      if (ts.isSpreadElement(element)) {
        const spread = staticValue(element.expression, options, seen)
        if (!Array.isArray(spread)) return undefined
        items.push(...spread)
        continue
      }
      const value = staticValue(element, options, seen)
      if (value === undefined) return undefined
      items.push(value)
    }
    return items
  }
  if (ts.isObjectLiteralExpression(node)) {
    const object: LitObject = {}
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = staticValue(property.expression, options, seen)
        if (!isPlainObject(spread ?? null)) return undefined
        Object.assign(object, spread)
        continue
      }
      const name = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name) || ts.isNumericLiteral(property.name))
        ? property.name.text : undefined
      if (!name || name === '__proto__') return undefined
      const value = ts.isPropertyAssignment(property) ? staticValue(property.initializer, options, seen)
        : ts.isShorthandPropertyAssignment(property) ? staticValue(property.name, options, seen) : undefined
      if (value === undefined) return undefined
      object[name] = value
    }
    return object
  }
  if (ts.isIdentifier(node) && node.text === 'undefined') return new Raw('undefined', null)
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    if (ts.isPropertyAccessExpression(node)) {
      const owner = staticValue(node.expression, options, seen)
      if (owner !== undefined) {
        if (isPlainObject(owner) && Object.hasOwn(owner, node.name.text)) return owner[node.name.text]
        if (Array.isArray(owner) && node.name.text === 'length') return owner.length
        return undefined
      }
    }
    const symbol = options.checker.getSymbolAtLocation(node)
    if (!symbol) return undefined
    const target = symbol.flags & ts.SymbolFlags.Alias ? options.checker.getAliasedSymbol(symbol) : symbol
    const declaration = target.valueDeclaration ?? target.declarations?.[0]
    // A media import resolves to the bundler's URL for that file.
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const specifier = importSpecifier(options.checker, symbol)
      if (specifier && mediaFile.test(specifier)) {
        const importer = node.getSourceFile().fileName
        const file = projectFile(options.root, path.resolve(path.dirname(importer), specifier))
        if (file && specifier.startsWith('.')) return new ImportRef(file, 'default', ts.isIdentifier(node) ? node.text : 'media')
      }
    }
    if (!declaration || seen.has(declaration)) return undefined
    if (ts.isVariableDeclaration(declaration) && declaration.initializer
      && ts.isVariableDeclarationList(declaration.parent) && declaration.parent.flags & ts.NodeFlags.Const) {
      const file = projectFile(options.root, declaration.getSourceFile().fileName)
      if (!file) return undefined
      const next = new Set(seen).add(declaration)
      const value = staticValue(declaration.initializer, options, next)
      if (value !== undefined) options.locate?.(file, declaration.getSourceFile().getLineAndCharacterOfPosition(declaration.getStart()).line + 1)
      return value
    }
    if (ts.isEnumMember(declaration) && declaration.initializer) return staticValue(declaration.initializer, options, seen)
  }
  if (ts.isElementAccessExpression(node)) {
    const owner = staticValue(node.expression, options, seen)
    const key = staticValue(node.argumentExpression, options, seen)
    if (isPlainObject(owner ?? null) && (typeof key === 'string' || typeof key === 'number') && Object.hasOwn(owner as LitObject, key)) return (owner as LitObject)[key]
    if (Array.isArray(owner) && typeof key === 'number') return owner[key]
  }
  return undefined
}

/** Leading literal of a URL-like expression: `'/api/x'`, `` `/api/${id}` `` → '/api/*'. */
export function urlPattern(input: ts.Expression | undefined, options: StaticOptions): string | null {
  if (!input) return null
  const node = unwrapExpression(input)
  const value = staticValue(node, options)
  if (typeof value === 'string') return value
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map(span => '*' + span.literal.text).join('')
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = urlPattern(node.left, options)
    const right = urlPattern(node.right, options)
    return (left ?? '*') + (right ?? '*')
  }
  if (ts.isNewExpression(node) && node.expression.getText() === 'URL') return urlPattern(node.arguments?.[0], options)
  return null
}

/**
 * Value type of a Promise-like type, or undefined. Uses the checker's internal
 * helper when present and falls back to the `Promise<T>`/`PromiseLike<T>` reference.
 */
export function promisedType(checker: ts.TypeChecker, type: ts.Type): ts.Type | undefined {
  const internal = (checker as ts.TypeChecker & { getPromisedTypeOfPromise?: (type: ts.Type) => ts.Type | undefined }).getPromisedTypeOfPromise
  if (internal) return internal.call(checker, type)
  const name = type.symbol?.name
  return name === 'Promise' || name === 'PromiseLike' ? checker.getTypeArguments(type as ts.TypeReference)[0] : undefined
}
