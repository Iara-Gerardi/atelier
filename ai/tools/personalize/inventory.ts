import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { extractStyleNodes } from './extract'
import { shortHash } from './hash'
import type { StyleInventory, StyleNode } from './schema'

const SOURCE_EXTS = ['.tsx', '.ts', '.jsx', '.js']

function posix(value: string): string {
  return value.split(path.sep).join('/')
}

function isComponentFile(file: string): boolean {
  return /^(?:components|app)\/.*\.[jt]sx$/.test(file) || /^\.atelier\/mocks\/components\/.*\.[jt]sx$/.test(file)
}

function resolveImport(root: string, fromFile: string, spec: string): string | null {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return null
  const base = spec.startsWith('@/')
    ? path.join(root, spec.slice(2))
    : path.resolve(path.dirname(path.join(root, fromFile)), spec)
  const candidates = [
    ...SOURCE_EXTS.map((ext) => base + ext),
    ...SOURCE_EXTS.map((ext) => path.join(base, `index${ext}`)),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return posix(path.relative(root, candidate))
    }
  }
  return null
}

function preferPreviewFile(root: string, file: string): string {
  if (file.startsWith('.atelier/mocks/')) return file
  const mock = posix(path.join('.atelier/mocks', file))
  return existsSync(path.join(root, mock)) ? mock : file
}

function importSpecs(source: string, file: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const specs: string[] = []
  sf.forEachChild((node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text)
    }
  })
  return specs
}

export function componentClosure(root: string, frameName: string): string[] {
  if (!/^[A-Za-z0-9_-]+$/.test(frameName)) {
    throw new Error(`Invalid frame name "${frameName}"`)
  }
  const frameFile = `.atelier/mocks/${frameName}.frame.tsx`
  if (!existsSync(path.join(root, frameFile))) {
    throw new Error(`No frame file for ${frameName}`)
  }
  const seen = new Set<string>()
  const components: string[] = []
  const queue = [frameFile]
  while (queue.length > 0 && seen.size < 40) {
    const file = queue.shift()
    if (!file || seen.has(file)) continue
    seen.add(file)
    const absolute = path.join(root, file)
    if (!existsSync(absolute)) continue
    if (isComponentFile(file)) components.push(file)
    const source = readFileSync(absolute, 'utf8')
    for (const spec of importSpecs(source, file)) {
      const resolved = resolveImport(root, file, spec)
      if (!resolved) continue
      const preferred = preferPreviewFile(root, resolved)
      if (!seen.has(preferred)) queue.push(preferred)
    }
  }
  return components
}

export function inventoryForFrame(root: string, frameName: string): StyleInventory {
  const files = componentClosure(root, frameName)
  const nodes: StyleNode[] = []
  const chunks: string[] = []
  for (const file of files) {
    const source = readFileSync(path.join(root, file), 'utf8')
    chunks.push(source)
    nodes.push(...extractStyleNodes(source, file))
  }
  return {
    schemaVersion: 1,
    frame: frameName,
    sourceFingerprint: shortHash(chunks.join('\n--\n')),
    nodes,
  }
}
