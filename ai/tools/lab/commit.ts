import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { shortHash } from '../personalize/hash'
import { replaceAxisClassToken } from './palette'
import type {
  LabCommitResult,
  LabControl,
  LabDiffHunk,
  LabDiffResult,
  LabPatchTarget,
  LabValues,
} from './schema'

interface SpanReplacement {
  start: number
  end: number
  text: string
  description: string
}

interface SnapshotRecord {
  schemaVersion: 1
  id: string
  frame: string
  createdAt: string
  files: Record<string, string>
}

function resolveInsideRoot(rootDir: string, relativeFile: string): string {
  const root = path.resolve(rootDir)
  const resolved = path.resolve(root, relativeFile)
  if (!resolved.startsWith(`${root}${path.sep}`) && resolved !== root) {
    throw new Error(`Refusing to touch path outside repository: ${relativeFile}`)
  }
  return resolved
}

function replaceLayoutClassLiteral(
  classLiteral: string,
  layoutKind: 'grid-cols' | 'max-width',
  nextToken: string,
): string {
  const tokens = classLiteral.split(/\s+/).filter(Boolean)
  if (layoutKind === 'grid-cols') {
    const idx = tokens.findIndex((token) => /^grid-cols-\d+$/.test(token))
    if (idx !== -1) {
      const next = [...tokens]
      next[idx] = nextToken
      return next.join(' ')
    }
    const filtered = tokens.filter((token) => token !== 'flex' && token !== 'flex-col')
    return ['grid', nextToken, ...filtered].join(' ')
  }
  const idx = tokens.findIndex((token) => /^max-w-(?:sm|md|lg|xl|2xl)$/.test(token))
  if (idx !== -1) {
    const next = [...tokens]
    next[idx] = nextToken
    return next.join(' ')
  }
  return [...tokens, nextToken].join(' ')
}

function escapeJsxText(value: string): string {
  return value.replace(/[{}<>]/g, '').trim()
}

function escapeJsString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
}

function planFileEdits(
  rootDir: string,
  controls: LabControl[],
  values: LabValues,
): Array<{ file: string; original: string; updated: string; descriptions: string[] }> {
  type ClassEdit = {
    attrStart: number
    attrEnd: number
    apply: (current: string) => string
    description: string
  }
  type DirectEdit = SpanReplacement

  const byFile = new Map<
    string,
    {
      classGroups: Map<string, { start: number; end: number; edits: ClassEdit[] }>
      direct: DirectEdit[]
    }
  >()

  function bucket(file: string) {
    let entry = byFile.get(file)
    if (!entry) {
      entry = { classGroups: new Map(), direct: [] }
      byFile.set(file, entry)
    }
    return entry
  }

  for (const control of controls) {
    const value = values[control.id]
    if (value === undefined || value === control.default) continue

    for (const target of control.patchTargets) {
      const fileBucket = bucket(target.file)
      if (target.kind === 'class-axis') {
        const key = `${target.attrStart}:${target.attrEnd}`
        const group = fileBucket.classGroups.get(key) ?? {
          start: target.attrStart,
          end: target.attrEnd,
          edits: [],
        }
        group.edits.push({
          attrStart: target.attrStart,
          attrEnd: target.attrEnd,
          apply: (current) => replaceAxisClassToken(current, target.axis, value as string | number),
          description: `${control.label} → ${String(value)}`,
        })
        fileBucket.classGroups.set(key, group)
      } else if (target.kind === 'layout-class') {
        const key = `${target.attrStart}:${target.attrEnd}`
        const group = fileBucket.classGroups.get(key) ?? {
          start: target.attrStart,
          end: target.attrEnd,
          edits: [],
        }
        group.edits.push({
          attrStart: target.attrStart,
          attrEnd: target.attrEnd,
          apply: (current) => replaceLayoutClassLiteral(current, target.layoutKind, String(value)),
          description: `${control.label} → ${String(value)}`,
        })
        fileBucket.classGroups.set(key, group)
      } else if (target.kind === 'copy-text') {
        const replacement =
          target.copyMode === 'attr-string'
            ? escapeJsString(String(value))
            : escapeJsxText(String(value))
        if (!replacement) continue
        fileBucket.direct.push({
          start: target.start,
          end: target.end,
          text: replacement,
          description: `${control.label} → "${replacement}"`,
        })
      } else if (target.kind === 'prop-value') {
        fileBucket.direct.push({
          start: target.start,
          end: target.end,
          text: escapeJsString(String(value)),
          description: `${control.label} → ${String(value)}`,
        })
      } else if (target.kind === 'constant-knob') {
        const nextLiteral =
          target.valueType === 'number' ? String(Number(value)) : String(Boolean(value))
        fileBucket.direct.push({
          start: target.start,
          end: target.end,
          text: nextLiteral,
          description: `${target.name} = ${nextLiteral}`,
        })
      }
    }
  }

  const planned: Array<{ file: string; original: string; updated: string; descriptions: string[] }> = []

  for (const [file, edits] of byFile.entries()) {
    const abs = resolveInsideRoot(rootDir, file)
    if (!existsSync(abs)) {
      throw new Error(`Target file not found: ${file}`)
    }
    const original = readFileSync(abs, 'utf8')
    const replacements: SpanReplacement[] = [...edits.direct]

    for (const group of edits.classGroups.values()) {
      let current = original.slice(group.start, group.end)
      const descriptions: string[] = []
      for (const step of group.edits) {
        current = step.apply(current)
        descriptions.push(step.description)
      }
      replacements.push({
        start: group.start,
        end: group.end,
        text: current,
        description: descriptions.join('; '),
      })
    }

    // Apply from end to start so byte offsets remain valid across edits.
    const sorted = [...replacements].sort((a, b) => b.start - a.start)
    let updated = original
    let lastStart = Infinity
    for (const rep of sorted) {
      if (rep.end > lastStart) {
        throw new Error(`Overlapping lab edits detected in ${file}`)
      }
      updated = updated.slice(0, rep.start) + rep.text + updated.slice(rep.end)
      lastStart = rep.start
    }

    if (updated !== original) {
      assertValidSyntax(file, updated)
      planned.push({
        file,
        original,
        updated,
        descriptions: sorted.reverse().map((item) => item.description),
      })
    }
  }

  return planned
}

function assertValidSyntax(file: string, source: string): void {
  const kind = file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : file.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const diagnostics = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []
  if (diagnostics.length > 0) {
    const msg = ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n')
    throw new Error(`Lab commit aborted: syntax error in ${file}: ${msg}`)
  }
}

function buildDiffHunk(
  file: string,
  original: string,
  updated: string,
  descriptions: string[],
): LabDiffHunk {
  const origLines = original.split('\n')
  const nextLines = updated.split('\n')
  const beforeLines: string[] = []
  const afterLines: string[] = []
  const max = Math.max(origLines.length, nextLines.length)
  for (let i = 0; i < max; i++) {
    const a = origLines[i]
    const b = nextLines[i]
    if (a !== b) {
      if (a !== undefined) beforeLines.push(`L${i + 1}: ${a}`)
      if (b !== undefined) afterLines.push(`L${i + 1}: ${b}`)
    }
  }
  return {
    file,
    before: beforeLines.join('\n'),
    after: afterLines.join('\n'),
    descriptions,
  }
}

export function previewLabDiff(
  rootDir: string,
  frame: string,
  controls: LabControl[],
  values: LabValues,
): LabDiffResult {
  const planned = planFileEdits(rootDir, controls, values)
  const files = planned.map((entry) =>
    buildDiffHunk(entry.file, entry.original, entry.updated, entry.descriptions),
  )
  return {
    frame,
    changes: files.reduce((sum, item) => sum + item.descriptions.length, 0),
    files,
  }
}

export function commitLabChanges(
  rootDir: string,
  frame: string,
  controls: LabControl[],
  values: LabValues,
): LabCommitResult {
  const planned = planFileEdits(rootDir, controls, values)
  if (planned.length === 0) {
    throw new Error('No source-backed changes to apply to the codebase.')
  }

  const now = new Date().toISOString()
  const snapshotId = `snap:${shortHash(`${frame}:${now}:${planned.map((p) => p.file).join(',')}`).slice(0, 10)}`
  const snapshot: SnapshotRecord = {
    schemaVersion: 1,
    id: snapshotId,
    frame,
    createdAt: now,
    files: Object.fromEntries(planned.map((item) => [item.file, item.original])),
  }

  const snapDir = path.join(rootDir, '.atelier/labs/snapshots')
  mkdirSync(snapDir, { recursive: true })
  writeFileSync(path.join(snapDir, `${snapshotId}.json`), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')

  const diffs: LabDiffHunk[] = []
  for (const entry of planned) {
    const abs = resolveInsideRoot(rootDir, entry.file)
    writeFileSync(abs, entry.updated, 'utf8')
    diffs.push(buildDiffHunk(entry.file, entry.original, entry.updated, entry.descriptions))
  }

  return {
    frame,
    appliedCount: diffs.reduce((sum, item) => sum + item.descriptions.length, 0),
    filesChanged: planned.map((item) => item.file),
    snapshotId,
    diffs,
  }
}

export function revertLabSnapshot(rootDir: string, snapshotId: string): string[] {
  const safeId = snapshotId.replace(/[^A-Za-z0-9:_-]/g, '')
  const snapPath = path.join(rootDir, '.atelier/labs/snapshots', `${safeId}.json`)
  if (!existsSync(snapPath)) {
    throw new Error(`Snapshot not found: ${snapshotId}`)
  }
  const snapshot = JSON.parse(readFileSync(snapPath, 'utf8')) as SnapshotRecord
  const restored: string[] = []
  for (const [file, content] of Object.entries(snapshot.files)) {
    const abs = resolveInsideRoot(rootDir, file)
    writeFileSync(abs, content, 'utf8')
    restored.push(file)
  }
  return restored
}

export function listLabPatchTargets(controls: LabControl[]): LabPatchTarget[] {
  return controls.flatMap((control) => control.patchTargets)
}
