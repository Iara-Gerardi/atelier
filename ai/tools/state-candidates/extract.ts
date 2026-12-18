import ts from 'typescript'

export type StateEvidenceKind =
  | 'prop-union'
  | 'react-state-union'
  | 'branch-comparison'
  | 'switch-case'
  | 'boolean-render-guard'
  | 'fallback-render'

/**
 * What a compared value is, from the component's point of view. Only `prop`,
 * `state`, `context` and `derived` subjects describe the component's own
 * situations. `data` subjects are fields of items the component receives
 * (`block.type`); they are data variations for fixtures, not states. Event
 * fields (`e.key`) are never candidates.
 */
export type StateSubject = 'prop' | 'state' | 'context' | 'derived' | 'data'

export interface StateEvidence {
  kind: StateEvidenceKind
  line: number
  expression: string
}

export interface StateCandidate {
  id: string
  /** Prop, state or binding name; the full access path for `data` subjects. */
  axis: string
  value: string | boolean
  /** Component whose body or props type holds the evidence. */
  component: string
  subject: StateSubject
  /** Access path as written, e.g. `props.status`, `block.type`. */
  path: string
  evidence: StateEvidence[]
}

interface MutableCandidate {
  axis: string
  value: string | boolean
  subject: StateSubject
  path: string
  evidence: StateEvidence[]
}

type Binding = 'prop' | 'props-object' | 'state' | 'context' | 'derived' | 'data' | 'event'

const VISUAL_BOOLEAN_NAME =
  /^(?:is|has|show|can)?(?:loading|loaded|pending|error|empty|disabled|success|open|closed|active|selected|expanded|collapsed|checked|visible|hidden|invalid)$/i
const BUILTIN_HOOK = /^use(?:State|Reducer|Ref|Memo|Callback|Effect|LayoutEffect|InsertionEffect|Id|Transition|DeferredValue|SyncExternalStore|ImperativeHandle|Optimistic|ActionState|FormStatus)$/
const COLLECTION_CALLBACK = /^(?:map|filter|find|findIndex|findLast|some|every|reduce|flatMap|forEach|sort|toSorted)$/

function scriptKindFor(fileName: string): ts.ScriptKind {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX
  if (fileName.endsWith('.js')) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function compactExpression(sourceFile: ts.SourceFile, node: ts.Node): string {
  return node.getText(sourceFile).replace(/\s+/g, ' ').trim().slice(0, 240)
}

function literalValues(type: ts.TypeNode): string[] {
  const nodes = ts.isUnionTypeNode(type) ? type.types : [type]
  return nodes.flatMap((node) =>
    ts.isLiteralTypeNode(node) && ts.isStringLiteralLike(node.literal) ? [node.literal.text] : []
  )
}

/** `a.b['c']` → ['a', 'b', 'c']; anything else → null. */
function accessPath(node: ts.Expression): string[] | null {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression
  if (ts.isIdentifier(node)) return [node.text]
  if (ts.isPropertyAccessExpression(node)) {
    const head = accessPath(node.expression)
    return head && [...head, node.name.text]
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    const head = accessPath(node.expression)
    return head && [...head, node.argumentExpression.text]
  }
  return null
}

function hasJsx(node: ts.Node): boolean {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true
  return node.getChildren().some(hasJsx)
}

function booleanStateId(axis: string): string {
  return axis
    .replace(/^(?:is|has|show|can)(?=[A-Z_])/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase()
}

function stateId(value: string | boolean): string {
  return String(value)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

function findFirstReturn(node: ts.Node): ts.ReturnStatement | null {
  if (ts.isReturnStatement(node)) return node
  for (const child of node.getChildren()) {
    const match = findFirstReturn(child)
    if (match) return match
  }
  return null
}

interface ComponentDeclaration {
  name: string
  fn: ts.FunctionLikeDeclaration
  /** Type annotation that names the props, from the parameter or `FC<Props>`. */
  propsType?: ts.TypeNode
}

function unwrapCallee(node: ts.Expression): ts.FunctionLikeDeclaration | undefined {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node
  // memo(...), forwardRef(...), React.memo(...)
  if (ts.isCallExpression(node) && node.arguments[0]) {
    const callee = node.expression.getText()
    if (/^(?:React\.)?(?:memo|forwardRef)$/.test(callee)) return unwrapCallee(node.arguments[0])
  }
  return undefined
}

function fcProps(type: ts.TypeNode | undefined): ts.TypeNode | undefined {
  if (type && ts.isTypeReferenceNode(type) && /(?:^|\.)(?:FC|FunctionComponent|VFC)$/.test(type.typeName.getText())) {
    return type.typeArguments?.[0]
  }
}

/** Top-level PascalCase functions that render JSX, and the default export. */
function componentDeclarations(sourceFile: ts.SourceFile): ComponentDeclaration[] {
  const found: ComponentDeclaration[] = []
  const add = (name: string, fn: ts.FunctionLikeDeclaration | undefined, annotated?: ts.TypeNode) => {
    if (!fn || !fn.body) return
    if (!/^[A-Z]/.test(name) && name !== 'default') return
    if (!hasJsx(fn.body)) return
    found.push({ name, fn, propsType: fn.parameters[0]?.type ?? fcProps(annotated) })
  }
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const isDefault = ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
      add(statement.name?.text ?? (isDefault ? 'default' : ''), statement)
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          add(declaration.name.text, unwrapCallee(declaration.initializer), declaration.type)
        }
      }
    } else if (ts.isExportAssignment(statement)) {
      add('default', unwrapCallee(statement.expression))
    }
  }
  return found
}

/** Property signatures of a props type, following same-file aliases and interfaces. */
function propSignatures(sourceFile: ts.SourceFile, type: ts.TypeNode | undefined, seen = new Set<string>()): ts.PropertySignature[] {
  if (!type) return []
  if (ts.isParenthesizedTypeNode(type)) return propSignatures(sourceFile, type.type, seen)
  if (ts.isTypeLiteralNode(type)) return type.members.filter(ts.isPropertySignature)
  if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
    return type.types.flatMap((member) => propSignatures(sourceFile, member, seen))
  }
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text
    if (seen.has(name)) return []
    seen.add(name)
    const generic = /^(?:Readonly|Partial|Required|PropsWithChildren)$/.test(name)
    if (generic) return propSignatures(sourceFile, type.typeArguments?.[0], seen)
    for (const statement of sourceFile.statements) {
      if (ts.isInterfaceDeclaration(statement) && statement.name.text === name) {
        const inherited = (statement.heritageClauses ?? []).flatMap((clause) => clause.types)
          .flatMap((heritage) => ts.isIdentifier(heritage.expression)
            ? propSignatures(sourceFile, ts.factory.createTypeReferenceNode(heritage.expression.text), seen)
            : [])
        return [...statement.members.filter(ts.isPropertySignature), ...inherited]
      }
      if (ts.isTypeAliasDeclaration(statement) && statement.name.text === name) {
        return propSignatures(sourceFile, statement.type, seen)
      }
    }
  }
  return []
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined
}

/**
 * Static state candidates, scoped per component. Each candidate names its
 * component and subject so a type in the same file, a keyboard key or a data
 * field never becomes a component state.
 */
export function extractStateCandidates(componentSource: string, fileName: string): StateCandidate[] {
  const sourceFile = ts.createSourceFile(fileName, componentSource, ts.ScriptTarget.Latest, true, scriptKindFor(fileName))
  const components = componentDeclarations(sourceFile)
  const results: StateCandidate[] = []

  for (const component of components) {
    const candidates = new Map<string, MutableCandidate>()
    const add = (axis: string, value: string | boolean, subject: StateSubject, path: string, kind: StateEvidenceKind, node: ts.Node) => {
      const key = `${subject}\u0000${axis}\u0000${String(value)}`
      const evidence: StateEvidence = { kind, line: lineOf(sourceFile, node), expression: compactExpression(sourceFile, node) }
      const existing = candidates.get(key)
      if (!existing) {
        candidates.set(key, { axis, value, subject, path, evidence: [evidence] })
        return
      }
      if (!existing.evidence.some((item) => item.kind === evidence.kind && item.line === evidence.line && item.expression === evidence.expression)) {
        existing.evidence.push(evidence)
      }
    }

    // Bindings visible in the component body.
    const bindings = new Map<string, { kind: Binding; name: string }>()
    const props = component.fn.parameters[0]
    if (props) {
      if (ts.isIdentifier(props.name)) bindings.set(props.name.text, { kind: 'props-object', name: props.name.text })
      else if (ts.isObjectBindingPattern(props.name)) {
        for (const element of props.name.elements) {
          if (!ts.isIdentifier(element.name)) continue
          if (element.dotDotDotToken) bindings.set(element.name.text, { kind: 'props-object', name: element.name.text })
          else {
            const prop = element.propertyName ? propertyNameText(element.propertyName) : element.name.text
            if (prop) bindings.set(element.name.text, { kind: 'prop', name: prop })
          }
        }
      }
    }

    for (const signature of propSignatures(sourceFile, component.propsType)) {
      const name = propertyNameText(signature.name)
      if (!name || !signature.type) continue
      for (const value of literalValues(signature.type)) add(name, value, 'prop', name, 'prop-union', signature)
    }

    const bindDeclaration = (node: ts.VariableDeclaration) => {
      const init = node.initializer
      const callee = init && ts.isCallExpression(init) ? init.expression.getText(sourceFile).replace(/^React\./, '') : undefined
      const kind: Binding = callee === 'useState' || callee === 'useReducer' ? 'state'
        : callee === 'useContext' || callee === 'use' || (callee && /^use[A-Z]/.test(callee) && !BUILTIN_HOOK.test(callee)) ? 'context'
          : 'derived'
      const names: string[] = []
      if (ts.isIdentifier(node.name)) names.push(node.name.text)
      else if (ts.isArrayBindingPattern(node.name)) {
        const first = node.name.elements[0]
        if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name)) names.push(first.name.text)
      } else {
        for (const element of node.name.elements) if (ts.isIdentifier(element.name)) names.push(element.name.text)
      }
      for (const name of names) if (!bindings.has(name)) bindings.set(name, { kind, name })
      if (callee === 'useState' && init && ts.isCallExpression(init) && init.typeArguments?.[0] && names[0]) {
        for (const value of literalValues(init.typeArguments[0])) add(names[0], value, 'state', names[0], 'react-state-union', node)
      }
    }

    /** Subject of an access path at a position, or null when it is not a component situation. */
    const classify = (path: string[], scope: Map<string, Binding>): { subject: StateSubject; axis: string } | null => {
      const [root, ...rest] = path
      const local = scope.get(root)
      if (local === 'event') return null
      if (local === 'data') return { subject: 'data', axis: path.join('.') }
      const binding = bindings.get(root)
      if (!binding) return null
      if (binding.kind === 'props-object') {
        if (!rest.length) return null
        return rest.length === 1 ? { subject: 'prop', axis: rest[0] } : { subject: 'data', axis: rest.join('.') }
      }
      if (binding.kind === 'prop') return rest.length ? { subject: 'data', axis: path.join('.') } : { subject: 'prop', axis: binding.name }
      if (binding.kind === 'state' || binding.kind === 'context') return { subject: binding.kind, axis: path.join('.') }
      if (binding.kind === 'derived') return rest.length ? { subject: 'data', axis: path.join('.') } : { subject: 'derived', axis: root }
      return null
    }

    const visit = (node: ts.Node, scope: Map<string, Binding>): void => {
      if (ts.isFunctionLike(node) && node !== component.fn) {
        // Parameters of collection callbacks are data items; other nested parameters are events or handler input.
        const call = node.parent && ts.isCallExpression(node.parent) ? node.parent : undefined
        const collection = call && ts.isPropertyAccessExpression(call.expression) && COLLECTION_CALLBACK.test(call.expression.name.text)
        const inner = new Map(scope)
        for (const parameter of node.parameters) {
          const names: string[] = []
          const collect = (name: ts.BindingName) => {
            if (ts.isIdentifier(name)) names.push(name.text)
            else for (const element of name.elements) if (!ts.isOmittedExpression(element)) collect(element.name)
          }
          collect(parameter.name)
          for (const name of names) inner.set(name, collection ? 'data' : 'event')
        }
        ts.forEachChild(node, (child) => visit(child, inner))
        return
      }

      if (ts.isBinaryExpression(node) && [
        ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ].includes(node.operatorToken.kind)) {
        const leftLiteral = ts.isStringLiteralLike(node.left) ? node.left.text : null
        const rightLiteral = ts.isStringLiteralLike(node.right) ? node.right.text : null
        const subjectNode = leftLiteral !== null ? node.right : rightLiteral !== null ? node.left : null
        const path = subjectNode && accessPath(subjectNode)
        const subject = path && classify(path, scope)
        const value = leftLiteral ?? rightLiteral
        if (subject && value !== null) add(subject.axis, value, subject.subject, path!.join('.'), 'branch-comparison', node)
      }

      if (ts.isCaseClause(node) && ts.isStringLiteralLike(node.expression)) {
        const path = accessPath(node.parent.parent.expression)
        const subject = path && classify(path, scope)
        if (subject) add(subject.axis, node.expression.text, subject.subject, path!.join('.'), 'switch-case', node)
      }

      let guard: ts.Expression | null = null
      if (ts.isIfStatement(node) && hasJsx(node.thenStatement)) guard = node.expression
      else if (ts.isConditionalExpression(node) && (hasJsx(node.whenTrue) || hasJsx(node.whenFalse))) guard = node.condition
      else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && hasJsx(node.right)) guard = node.left
      if (guard) {
        const operand = ts.isPrefixUnaryExpression(guard) && guard.operator === ts.SyntaxKind.ExclamationToken ? guard.operand : guard
        const path = accessPath(operand)
        const subject = path && classify(path, scope)
        const last = path?.[path.length - 1]
        if (subject && subject.subject !== 'data' && last && VISUAL_BOOLEAN_NAME.test(last)) {
          add(subject.axis, true, subject.subject, path!.join('.'), 'boolean-render-guard', guard)
        }
      }
      ts.forEachChild(node, (child) => visit(child, scope))
    }
    // Declarations first so later comparisons know their subjects regardless of order.
    const declare = (node: ts.Node): void => {
      if (ts.isFunctionLike(node) && node !== component.fn) return
      if (ts.isVariableDeclaration(node)) bindDeclaration(node)
      ts.forEachChild(node, declare)
    }
    if (component.fn.body) declare(component.fn.body)
    if (component.fn.body) visit(component.fn.body, new Map())

    // PropTypes.oneOf on `Component.propTypes = {...}`.
    for (const statement of sourceFile.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) continue
      const { left, right } = statement.expression
      if (!ts.isPropertyAccessExpression(left) || left.name.text !== 'propTypes' || left.expression.getText(sourceFile) !== component.name) continue
      if (!ts.isObjectLiteralExpression(right)) continue
      for (const property of right.properties) {
        if (!ts.isPropertyAssignment(property)) continue
        const name = propertyNameText(property.name)
        const init = property.initializer
        if (!name || !ts.isCallExpression(init) || !ts.isPropertyAccessExpression(init.expression) || init.expression.name.text !== 'oneOf') continue
        const values = init.arguments[0]
        if (!values || !ts.isArrayLiteralExpression(values)) continue
        for (const element of values.elements) if (ts.isStringLiteralLike(element)) add(name, element.text, 'prop', name, 'prop-union', property)
      }
    }

    const extracted = [...candidates.values()]
    const situations = extracted.filter((candidate) => candidate.subject !== 'data')
    if (!situations.some((candidate) => typeof candidate.value === 'string')) {
      const firstReturn = findFirstReturn(component.fn.body!) ?? component.fn
      add('render', 'default', 'derived', 'render', 'fallback-render', firstReturn)
    }

    const mutable = [...candidates.values()]
    const baseIds = mutable.map((candidate) => typeof candidate.value === 'boolean' ? booleanStateId(candidate.axis) : stateId(candidate.value))
    const counts = new Map<string, number>()
    for (const id of baseIds) counts.set(id, (counts.get(id) ?? 0) + 1)
    const usedIds = new Map<string, number>()
    const ordered = mutable.map((candidate, index) => {
      const baseId = baseIds[index] || stateId(candidate.axis) || `state-${index + 1}`
      const qualifiedId = (counts.get(baseId) ?? 0) > 1 ? `${stateId(candidate.axis)}-${baseId}` : baseId
      const seen = usedIds.get(qualifiedId) ?? 0
      usedIds.set(qualifiedId, seen + 1)
      const id = seen === 0 ? qualifiedId : `${qualifiedId}-${seen + 1}`
      return {
        id, axis: candidate.axis, value: candidate.value, component: component.name,
        subject: candidate.subject, path: candidate.path,
        evidence: candidate.evidence.sort((a, b) => a.line - b.line),
      }
    }).sort((a, b) => {
      const aFallback = a.evidence[0].kind === 'fallback-render'
      const bFallback = b.evidence[0].kind === 'fallback-render'
      if (aFallback !== bFallback) return aFallback ? 1 : -1
      return a.evidence[0].line - b.evidence[0].line
    })
    results.push(...ordered)
  }
  return results
}
