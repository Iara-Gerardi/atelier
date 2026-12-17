import ts from 'typescript'

/** Only synthesize plain data. Don't instantiate application classes or evaluate defaults. */
export function sampleValue(checker: ts.TypeChecker, type: ts.Type, key: string, depth = 0, budget = { left: 48 }): string {
  if (--budget.left < 0 || depth > 5) return 'undefined'
  const nullable = type.isUnion() && type.types.some(t => t.flags & ts.TypeFlags.Null)
  type = checker.getNonNullableType(type)
  if (nullable && type.isClass()) return 'null'
  if (type.symbol?.name === 'RefObject' || type.symbol?.name === 'MutableRefObject') return '{current: null}'
  if (type.isStringLiteral() || type.isNumberLiteral()) return JSON.stringify(type.value)
  if (type.flags & ts.TypeFlags.BooleanLike) return type.flags & ts.TypeFlags.BooleanLiteral ? checker.typeToString(type) : 'false'
  if (type.flags & ts.TypeFlags.NumberLike) return /^(width|height|size)$/i.test(key) ? '120' : '1'
  if (type.flags & ts.TypeFlags.StringLike) {
    if (/^(href|url|src|imageUrl|avatarUrl)$/i.test(key)) return '"#"'
    if (/color|^hex$/i.test(key)) return '"#64748b"'
    if (/^(createdAt|updatedAt|date)$/i.test(key)) return '"2025-01-01T00:00:00Z"'
    return JSON.stringify('Sample ' + key.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()).trim())
  }
  const signature = type.getCallSignatures()[0]
  if (signature) {
    const result = signature.getReturnType()
    if (result.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Void | ts.TypeFlags.Never)) return '() => {}'
    const value = sampleValue(checker, result, key, depth + 1, budget)
    return value === 'undefined' ? '() => {}' : '() => (' + value + ')'
  }
  if (key === 'children' || type.aliasSymbol?.name === 'ReactNode') return '"Sample content"'
  if (type.isUnion()) return sampleValue(checker, type.types[0], key, depth + 1, budget)
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const args = checker.getTypeArguments(type as ts.TypeReference)
    const items = args.slice(0, 8).map(t => sampleValue(checker, t, key, depth + 1, budget))
    if (!depth && !checker.isTupleType(type) && items.length === 1 && items[0].includes('"id": "Sample id"')) {
      const item = items[0]
      return '[' + [1, 2, 3].map(i => item.replace('"id": "Sample id"', '"id": "sample-' + i + '"')).join(', ') + ']'
    }
    return items.includes('undefined') ? '[]' : '[' + items.join(', ') + ']'
  }
  if (type.symbol?.name === 'Date') return 'new Date("2025-01-01T00:00:00Z")'
  if (type.symbol?.name === 'Promise') {
    const value = checker.getTypeArguments(type as ts.TypeReference)[0]
    return value ? 'Promise.resolve(' + sampleValue(checker, value, key, depth + 1, budget) + ')' : 'undefined'
  }
  if (!(type.flags & ts.TypeFlags.Object || type.isIntersection())) return 'undefined'
  const fields: string[] = []
  for (const field of type.getProperties()) {
    if (budget.left <= 0 || fields.length >= 20) break
    if (field.flags & ts.SymbolFlags.Optional || !/^[\w-]+$/.test(field.name) || field.name === '__proto__') continue
    const node = field.valueDeclaration ?? field.declarations?.[0]
    if (!node || node.getSourceFile().fileName.endsWith('/lib.dom.d.ts')) continue
    const value = sampleValue(checker, checker.getTypeOfSymbolAtLocation(field, node), field.name, depth + 1, budget)
    if (value !== 'undefined') fields.push(JSON.stringify(field.name) + ': ' + value)
  }
  return '{' + fields.join(', ') + '}'
}
