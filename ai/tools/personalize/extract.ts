import ts from 'typescript'
import { shortHash } from './hash'
import type { PropBinding, Repeat, StyleNode } from './schema'
import {
  STYLE_AXES,
  isFullRadius,
  layoutTokens,
  parseAxes,
  type StyleAxis,
} from './tailwind'

export interface StyleSite extends StyleNode {
  /** Start offset of the JSX opening tag. Shared with the preview transform. */
  openStart: number
}

interface ClassMap {
  name: string
  prop: string
  values: string[]
  map: Record<string, string>
  covers: StyleAxis[]
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX
  if (file.endsWith('.js')) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function functionName(node: ts.Node): string {
  if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.name) return node.name.text
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name.text
  return 'anonymous'
}

function propNameFrom(varName: string): string {
  const stripped = varName.replace(/(Classes|ClassNames|ClassMap|Map)$/, '')
  const base = stripped || varName
  return base.charAt(0).toLowerCase() + base.slice(1)
}

function propertyName(name: ts.PropertyName, sf: ts.SourceFile): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text
  if (ts.isNumericLiteral(name)) return name.text
  return name.getText(sf)
}

function readStringMap(expr: ts.Expression, sf: ts.SourceFile): Record<string, string> | null {
  if (!ts.isObjectLiteralExpression(expr)) return null
  const map: Record<string, string> = {}
  for (const prop of expr.properties) {
    if (!ts.isPropertyAssignment(prop)) return null
    const key = propertyName(prop.name, sf)
    if (!key || !ts.isStringLiteralLike(prop.initializer)) return null
    map[key] = prop.initializer.text
  }
  return Object.keys(map).length > 0 ? map : null
}

function collectClassMaps(sf: ts.SourceFile): ClassMap[] {
  const maps: ClassMap[] = []
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const map = readStringMap(node.initializer, sf)
      if (map && /Classes$|ClassNames$|ClassMap$/.test(node.name.text)) {
        const covers = STYLE_AXES.filter((axis) =>
          Object.values(map).some((classes) => parseAxes(classes).includes(axis)),
        )
        maps.push({
          name: node.name.text,
          prop: propNameFrom(node.name.text),
          values: Object.keys(map),
          map,
          covers,
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return maps
}

function tagText(tag: ts.JsxTagNameExpression, sf: ts.SourceFile): string {
  if (ts.isIdentifier(tag)) return tag.text
  if (ts.isPropertyAccessExpression(tag)) return tag.name.text
  return tag.getText(sf)
}

function isIntrinsic(tag: string): boolean {
  return tag.length > 0 && tag[0] === tag[0].toLowerCase() && !tag.includes('.')
}

function classFromAttribute(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): { literal: string | null; expr: string | null; referenced: string[] } {
  const attr = opening.attributes.properties.find(
    (prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText(sf) === 'className',
  )
  if (!attr?.initializer) return { literal: null, expr: null, referenced: [] }
  if (ts.isStringLiteral(attr.initializer)) {
    return { literal: attr.initializer.text, expr: null, referenced: [] }
  }
  if (!ts.isJsxExpression(attr.initializer) || !attr.initializer.expression) {
    return { literal: null, expr: null, referenced: [] }
  }
  const expression = attr.initializer.expression
  const referenced: string[] = []
  const walk = (node: ts.Node) => {
    if (ts.isIdentifier(node)) referenced.push(node.text)
    ts.forEachChild(node, walk)
  }
  walk(expression)
  if (ts.isStringLiteral(expression)) return { literal: expression.text, expr: null, referenced }
  if (ts.isNoSubstitutionTemplateLiteral(expression)) {
    return { literal: expression.text, expr: null, referenced }
  }
  if (ts.isTemplateExpression(expression)) {
    const parts = [expression.head.text]
    for (const span of expression.templateSpans) parts.push(span.literal.text)
    const literal = parts.join(' ').replace(/\s+/g, ' ').trim()
    return { literal: literal || null, expr: expression.getText(sf), referenced }
  }
  return { literal: null, expr: expression.getText(sf), referenced }
}

function mapCallOf(node: ts.Node, sf: ts.SourceFile): string | null {
  const parent = node.parent
  if (!parent || !ts.isCallExpression(parent)) return null
  const expr = parent.expression
  if (!ts.isPropertyAccessExpression(expr) || expr.name.text !== 'map') return null
  return expr.expression.getText(sf).replace(/\s+/g, ' ').slice(0, 80)
}

function controllableAxes(className: string): StyleAxis[] {
  return parseAxes(className).filter((axis) => !(axis === 'radius' && isFullRadius(className)))
}

export function collectStyleSites(source: string, file: string): StyleSite[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file))
  const classMaps = collectClassMaps(sf)
  const sites: StyleSite[] = []
  const counts = new Map<string, number>()

  function visit(node: ts.Node, owner: string, repeat: Repeat) {
    let nextOwner = owner
    let nextRepeat = repeat
    if (ts.isFunctionLike(node)) {
      const name = functionName(node)
      nextOwner = owner === 'module' ? name : `${owner}.${name}`
      const mapped = mapCallOf(node, sf)
      if (mapped) nextRepeat = { kind: 'map', expression: mapped }
    }

    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null
    if (opening) {
      const tag = tagText(opening.tagName, sf)
      const classes = classFromAttribute(opening, sf)
      const literal = classes.literal ?? ''
      const axes = controllableAxes(literal)
      const layout = layoutTokens(literal)
      const bindings: PropBinding[] = classMaps
        .filter((map) => classes.referenced.includes(map.name) && map.covers.length > 0)
        .map((map) => ({
          prop: map.prop,
          kind: 'enum-map' as const,
          values: map.values,
          map: map.map,
          covers: map.covers.filter((axis) => !axes.includes(axis)),
        }))
        .filter((binding) => binding.covers.length > 0)
      if (axes.length > 0 || bindings.length > 0 || layout.length > 0) {
        const line = sf.getLineAndCharacterOfPosition(opening.getStart(sf)).line + 1
        const key = `${file}:${line}:${tag}`
        const occurrence = counts.get(key) ?? 0
        counts.set(key, occurrence + 1)
        sites.push({
          id: `style:${shortHash(`${key}:${occurrence}`)}`,
          file,
          line,
          owner: nextOwner,
          tag,
          intrinsic: isIntrinsic(tag),
          classLiteral: classes.literal,
          classExpr: classes.expr,
          axes,
          layout,
          propBindings: bindings,
          repeat: nextRepeat,
          openStart: opening.getStart(sf),
        })
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextOwner, nextRepeat))
  }

  visit(sf, 'module', { kind: 'once' })
  return sites
}

export function extractStyleNodes(source: string, file: string): StyleNode[] {
  return collectStyleSites(source, file).map(({ openStart: _openStart, ...node }) => node)
}
