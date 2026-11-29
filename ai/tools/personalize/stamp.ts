import ts from 'typescript'
import { collectStyleSites } from './extract'

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX
  return ts.ScriptKind.TS
}

function withNodeId<T extends ts.JsxOpeningElement | ts.JsxSelfClosingElement>(
  factory: ts.NodeFactory,
  node: T,
  id: string,
): T {
  const already = node.attributes.properties.some(
    (prop) => ts.isJsxAttribute(prop) && prop.name.getText() === 'data-personalize-node',
  )
  if (already) return node
  const attr = factory.createJsxAttribute(
    factory.createIdentifier('data-personalize-node'),
    factory.createStringLiteral(id),
  )
  const attributes = factory.createJsxAttributes([...node.attributes.properties, attr])
  if (ts.isJsxOpeningElement(node)) {
    return factory.updateJsxOpeningElement(node, node.tagName, node.typeArguments, attributes) as T
  }
  return factory.updateJsxSelfClosingElement(node, node.tagName, node.typeArguments, attributes) as T
}

/** Preview-only. Inserts the same ids `extractStyleNodes` assigns, and only on nodes that can be controlled. */
export function stampPersonalizeSource(source: string, file: string): string {
  const controllable = collectStyleSites(source, file).filter((site) => site.axes.length > 0 || site.propBindings.length > 0)
  if (controllable.length === 0) return source
  const byStart = new Map(controllable.map((site) => [site.openStart, site.id]))
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file))
  const transformer: ts.TransformerFactory<ts.SourceFile> = (context) => (sourceFile) => {
    const factory = context.factory
    const visit: ts.Visitor = (node) => {
      const start = node.getStart(sourceFile)
      const id = byStart.get(start)
      const next = ts.visitEachChild(node, visit, context)
      if (!id) return next
      if (ts.isJsxOpeningElement(next)) return withNodeId(factory, next, id)
      if (ts.isJsxSelfClosingElement(next)) return withNodeId(factory, next, id)
      return next
    }
    return ts.visitNode(sourceFile, visit) as ts.SourceFile
  }
  const result = ts.transform(sf, [transformer])
  const printed = ts.createPrinter().printFile(result.transformed[0])
  result.dispose()
  return printed
}

export function shouldStamp(file: string): boolean {
  if (/\.(test|spec)\.[jt]sx$/.test(file)) return false
  return /^(?:components|app)\/.*\.[jt]sx$/.test(file) || /^\.atelier\/mocks\/components\/.*\.[jt]sx$/.test(file)
}
