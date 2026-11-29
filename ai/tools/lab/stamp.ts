import ts from 'typescript'
import { collectLabExtraction, type LabStampSite } from './extract'

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX
  return ts.ScriptKind.TS
}

function appendAttrs<T extends ts.JsxOpeningElement | ts.JsxSelfClosingElement>(
  factory: ts.NodeFactory,
  node: T,
  site: LabStampSite,
): T {
  const existingNames = new Set(
    node.attributes.properties
      .filter((prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop))
      .map((prop) => prop.name.getText()),
  )
  const additions: ts.JsxAttribute[] = []

  if (site.personalizeNodeId && !existingNames.has('data-personalize-node')) {
    additions.push(
      factory.createJsxAttribute(
        factory.createIdentifier('data-personalize-node'),
        factory.createStringLiteral(site.personalizeNodeId),
      ),
    )
  }
  if (site.labNodeId && !existingNames.has('data-lab-node')) {
    additions.push(
      factory.createJsxAttribute(
        factory.createIdentifier('data-lab-node'),
        factory.createStringLiteral(site.labNodeId),
      ),
    )
  }
  if (site.copyId && !existingNames.has('data-lab-copy')) {
    additions.push(
      factory.createJsxAttribute(
        factory.createIdentifier('data-lab-copy'),
        factory.createStringLiteral(site.copyId),
      ),
    )
  }
  if (site.copyAttrs && site.copyAttrs.length > 0 && !existingNames.has('data-lab-attr')) {
    const encoded = site.copyAttrs.map((entry) => `${entry.attr}=${entry.id}`).join(';')
    additions.push(
      factory.createJsxAttribute(
        factory.createIdentifier('data-lab-attr'),
        factory.createStringLiteral(encoded),
      ),
    )
  }

  if (additions.length === 0) return node
  const attributes = factory.createJsxAttributes([...node.attributes.properties, ...additions])
  if (ts.isJsxOpeningElement(node)) {
    return factory.updateJsxOpeningElement(node, node.tagName, node.typeArguments, attributes) as T
  }
  return factory.updateJsxSelfClosingElement(node, node.tagName, node.typeArguments, attributes) as T
}

/**
 * Preview-only AST transform. Stamps `data-lab-*` (and `data-personalize-node`)
 * attributes matching `collectLabExtraction` so live DOM measurements and
 * non-destructive throwaway lab previews bind accurately to source nodes.
 */
export function stampLabSource(source: string, file: string): string {
  const { stampSites } = collectLabExtraction(source, file)
  if (stampSites.length === 0) return source
  const byStart = new Map(stampSites.map((site) => [site.openStart, site]))
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file))
  const transformer: ts.TransformerFactory<ts.SourceFile> = (context) => (sourceFile) => {
    const factory = context.factory
    const visit: ts.Visitor = (node) => {
      const start = node.getStart(sourceFile)
      const site = byStart.get(start)
      const next = ts.visitEachChild(node, visit, context)
      if (!site) return next
      if (ts.isJsxOpeningElement(next)) return appendAttrs(factory, next, site)
      if (ts.isJsxSelfClosingElement(next)) return appendAttrs(factory, next, site)
      return next
    }
    return ts.visitNode(sourceFile, visit) as ts.SourceFile
  }
  const result = ts.transform(sf, [transformer])
  const printed = ts.createPrinter().printFile(result.transformed[0])
  result.dispose()
  return printed
}

export function shouldStampLab(file: string): boolean {
  if (/\.(test|spec)\.[jt]sx$/.test(file)) return false
  return /^(?:components|app)\/.*\.[jt]sx$/.test(file) || /^\.atelier\/mocks\/components\/.*\.[jt]sx$/.test(file)
}
