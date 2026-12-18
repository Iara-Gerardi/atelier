import ts from 'typescript'
import { Media, Raw, Unresolved, promisedType, type Lit, type LitObject, type MediaRole } from './literals'

/**
 * Type-driven synthetic values. Only plain data is built: application classes
 * are never instantiated and defaults are never evaluated. Every value made
 * here is labelled `synthetic` by the caller.
 */
export interface SynthesisContext {
  /** Remaining type nodes this value may visit. Exhaustion is reported, never silent. */
  budget: { left: number }
  /** Running counter that keeps ids unique at every depth of one value. */
  ids: { next: number }
  /** Media role per dotted path below the prop (from how the component uses it). */
  roles?: Map<string, { role: MediaRole; prefix: string; suffix: string }>
  truncated: boolean
  /** Paths whose type could not be resolved (any, unknown, missing import). */
  unresolved: string[]
}

export function synthesisContext(roles?: SynthesisContext['roles'], budget = 160): SynthesisContext {
  return { budget: { left: budget }, ids: { next: 1 }, roles, truncated: false, unresolved: [] }
}

const urlish = /(?:src|url|href|link|image|img|avatar|thumb|thumbnail|poster|cover|logo|photo|picture|banner)$/i
const leadingMedia = /^(?:image|img|avatar|thumb|thumbnail|poster|cover|logo|photo|picture|banner|video)/i

/** Media role from a prop or field name, used when no data flow names it. */
export function roleFromName(key: string): MediaRole | undefined {
  if (!urlish.test(key) && !leadingMedia.test(key)) return undefined
  if (/video|movie|clip/i.test(key)) return 'video'
  if (/audio|sound/i.test(key)) return 'audio'
  if (/^(?:href|url|link|website|homepage|permalink)$/i.test(key) || /(?:Href|Link)$/.test(key)) return 'link'
  return 'image'
}

function words(key: string) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim()
}

function isReactNodeType(type: ts.Type, checker: ts.TypeChecker): boolean {
  const names = [type.aliasSymbol?.name, type.symbol?.name, checker.typeToString(type)]
  return names.some(name => name !== undefined && /^(?:ReactNode|ReactElement|Element|JSX\.Element|ReactPortal|React\.ReactNode|React\.ReactElement)\b/.test(name))
}

function nonNullable(checker: ts.TypeChecker, type: ts.Type) {
  return checker.getNonNullableType(type)
}

export function isUnresolvedType(type: ts.Type): boolean {
  return Boolean(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) || (type as { intrinsicName?: string }).intrinsicName === 'error'
}

/**
 * Build a value for `type`. `path` is the dotted path below the prop, used to
 * find media roles. Strings inside list items get an index suffix so items are
 * distinguishable in a preview and in assertions.
 */
export function synthesize(checker: ts.TypeChecker, type: ts.Type, key: string, context: SynthesisContext, path: string[] = [], depth = 0, item?: number): Lit {
  if (--context.budget.left < 0 || depth > 5) {
    context.truncated = true
    return new Unresolved('fixture-truncated')
  }
  const dotted = path.join('.')
  if (isUnresolvedType(type)) {
    context.unresolved.push(dotted || key)
    return new Unresolved('needs-fixture')
  }
  const wasNullable = type.isUnion() && type.types.some(t => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined))
  type = nonNullable(checker, type)
  if (type.flags & ts.TypeFlags.Never) return wasNullable ? null : new Unresolved('never')
  if (type.symbol?.name === 'RefObject' || type.symbol?.name === 'MutableRefObject' || type.symbol?.name === 'Ref') return new Raw('{ current: null }', null)
  if (type.isStringLiteral() || type.isNumberLiteral()) return type.value
  if (type.flags & ts.TypeFlags.BooleanLike) return type.flags & ts.TypeFlags.BooleanLiteral ? checker.typeToString(type) === 'true' : false
  if (type.flags & ts.TypeFlags.NumberLike) {
    if (/^id$/i.test(key)) return context.ids.next++
    if (/^(?:width|height|size|w|h)$/i.test(key)) return 120
    if (/count|total|length|amount|quantity/i.test(key)) return 2
    return 1
  }
  if (type.flags & ts.TypeFlags.BigIntLike) return new Raw('1n', '1')
  if (type.flags & ts.TypeFlags.StringLike) {
    const role = context.roles?.get(dotted)
    if (role) return new Media(role.role, dotted || key, role.prefix, role.suffix)
    const named = roleFromName(key)
    if (named) return new Media(named, dotted || key)
    if (/^(?:id|key|slug|uuid)$|Id$/.test(key)) return words(key).replace(/\s+/g, '-') + '-' + context.ids.next++
    if (/colou?r|^hex$/i.test(key)) return '#64748b'
    if (/(?:At|Date|Time)$|^(?:date|time|timestamp)$/.test(key)) return '2025-01-01T00:00:00Z'
    if (/e-?mail/i.test(key)) return 'person@example.test'
    return 'Sample ' + words(key) + (item ? ' ' + item : '')
  }
  if (type.isUnion()) {
    // Prefer a member that carries content; literal unions take their first value.
    const members = type.types.filter(t => !(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)))
    const pick = members.find(t => t.flags & ts.TypeFlags.Object && !t.getCallSignatures().length) ?? members[0]
    return synthesize(checker, pick, key, context, path, depth + 1, item)
  }
  const signature = type.getCallSignatures()[0]
  if (signature) {
    const result = signature.getReturnType()
    const promised = promisedType(checker, result)
    if (promised) {
      if (promised.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return new Raw('async () => {}', { $callback: 'noop' })
      const value = synthesize(checker, promised, key, context, path, depth + 1)
      return value instanceof Unresolved || value instanceof Media ? new Raw('async () => {}', { $callback: 'noop' }) : new Raw('async () => (' + printPlain(value) + ')', { $callback: 'returns' })
    }
    if (result.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.Undefined)) return new Raw('() => {}', { $callback: 'noop' })
    if (isReactNodeType(result, checker)) return new Raw('() => null', { $callback: 'returns' })
    const value = synthesize(checker, result, key, context, path, depth + 1)
    return value instanceof Unresolved || value instanceof Media ? new Raw('() => {}', { $callback: 'noop' }) : new Raw('() => (' + printPlain(value) + ')', { $callback: 'returns' })
  }
  if (isReactNodeType(type, checker)) return new Raw('<span data-atelier-synthetic="node">' + escapeText('Sample ' + words(key)) + '</span>', null)
  if (checker.isTupleType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference).map((member, index) => synthesize(checker, member, key, context, [...path, String(index)], depth + 1))
  }
  if (checker.isArrayType(type) || type.symbol?.name === 'ReadonlyArray') {
    const element = checker.getTypeArguments(type as ts.TypeReference)[0]
    if (!element) return []
    // A list of a discriminated union gets one item per member (data variations), otherwise two items.
    const members = nonNullable(checker, element)
    const variants = members.isUnion() && members.types.filter(t => t.flags & ts.TypeFlags.Object && !t.getCallSignatures().length).length > 1
      ? members.types.filter(t => t.flags & ts.TypeFlags.Object && !t.getCallSignatures().length).slice(0, 4) : [element, element]
    return variants.map((member, index) => synthesize(checker, member, singular(key), context, [...path, '*'], depth + 1, index + 1))
  }
  if (type.symbol?.name === 'Date') return new Raw('new Date("2025-01-01T00:00:00Z")', '2025-01-01T00:00:00Z')
  if (type.symbol?.name === 'Map') return new Raw('new Map()', {})
  if (type.symbol?.name === 'Set') return new Raw('new Set()', [])
  if (type.symbol?.name === 'Promise') {
    const value = checker.getTypeArguments(type as ts.TypeReference)[0]
    const resolved = value ? synthesize(checker, value, key, context, path, depth + 1) : null
    return new Raw('Promise.resolve(' + (resolved instanceof Unresolved || resolved instanceof Media ? 'undefined' : printPlain(resolved)) + ')', null)
  }
  if (type.isClass() || /^(?:HTML\w*Element|Element|Node|Event|File|Blob|Window|Document)$/.test(type.symbol?.name ?? '')) {
    return wasNullable ? null : new Unresolved('needs-fixture')
  }
  if (!(type.flags & ts.TypeFlags.Object || type.isIntersection())) return new Unresolved('needs-fixture')
  const object: LitObject = {}
  const properties = type.getProperties()
  if (!properties.length) {
    const index = type.getStringIndexType()
    if (index) object[singular(key) + '-1'] = synthesize(checker, index, singular(key), context, [...path, '*'], depth + 1)
    return object
  }
  for (const field of properties.slice(0, 24)) {
    if (!/^[\w$-]+$/.test(field.name) || field.name === '__proto__') continue
    const node = field.valueDeclaration ?? field.declarations?.[0]
    if (node?.getSourceFile().fileName.endsWith('/lib.dom.d.ts')) continue
    const optional = Boolean(field.flags & ts.SymbolFlags.Optional)
    // Optional fields are filled while the budget allows, so templates never print "undefined".
    if (optional && (context.budget.left < 24 || depth > 3)) continue
    const fieldType = node ? checker.getTypeOfSymbolAtLocation(field, node) : checker.getTypeOfSymbol(field)
    const value = synthesize(checker, fieldType, field.name, context, [...path, field.name], depth + 1, item)
    // An optional field that cannot be built completely is left out rather than half-built.
    if (optional && containsUnresolved(value)) continue
    if (value instanceof Unresolved) {
      if (value.reason === 'needs-fixture') { object[field.name] = null; continue }
    }
    object[field.name] = value
  }
  return object
}

function containsUnresolved(value: Lit): boolean {
  if (value instanceof Unresolved) return true
  if (Array.isArray(value)) return value.some(containsUnresolved)
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype && Object.values(value as LitObject).some(containsUnresolved)
}

function singular(key: string) {
  return key.endsWith('ies') ? key.slice(0, -3) + 'y' : key.endsWith('s') && key.length > 3 ? key.slice(0, -1) : key
}

function escapeText(text: string) {
  return text.replace(/[{}<>&]/g, '')
}

/** Print plain synthetic data inside a callback body (no imports, no media). */
function printPlain(value: Lit): string {
  if (value === null) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(printPlain).join(', ') + ']'
  if (value instanceof Raw) return value.code
  if (value instanceof Media || value instanceof Unresolved) return 'undefined'
  if (Object.getPrototypeOf(value) !== Object.prototype) return 'undefined'
  return '{ ' + Object.entries(value as LitObject).map(([key, item]) => JSON.stringify(key) + ': ' + printPlain(item)).join(', ') + ' }'
}
