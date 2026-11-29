import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { collectStyleSites } from '../personalize/extract'
import { shortHash } from '../personalize/hash'
import { componentClosure } from '../personalize/inventory'
import type { PropBinding, Repeat, Role } from '../personalize/schema'
import {
  AXIS_LABEL,
  STYLE_AXES,
  classTokens,
  isFullRadius,
  parseAxes,
  type StyleAxis,
} from './palette'
import type { LabInventory, LabNode, LabPatchTarget } from './schema'

export interface LabStampSite {
  openStart: number
  labNodeId?: string
  personalizeNodeId?: string
  copyId?: string
  copyAttrs?: Array<{ attr: string; id: string }>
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

function componentName(owner: string): string {
  const parts = owner.split('.').filter((part) => part !== 'module' && part !== 'anonymous')
  return parts[parts.length - 1] ?? owner
}

function tagText(tag: ts.JsxTagNameExpression, sf: ts.SourceFile): string {
  if (ts.isIdentifier(tag)) return tag.text
  if (ts.isPropertyAccessExpression(tag)) return tag.name.text
  return tag.getText(sf)
}

function isIntrinsic(tag: string): boolean {
  return tag.length > 0 && tag[0] === tag[0].toLowerCase() && !tag.includes('.')
}

function inferRole(tag: string, owner: string, axis?: StyleAxis): Role {
  const lowTag = tag.toLowerCase()
  const lowOwner = owner.toLowerCase()
  if (lowTag === 'img' || lowTag === 'svg') return 'media'
  if (lowTag === 'button' || lowTag === 'a' || lowOwner.includes('button')) return 'control'
  if (/^h[1-6]$/.test(lowTag)) return 'text'
  if (lowOwner.includes('badge')) return 'accent'
  if (lowOwner.includes('pagination')) return 'chrome'
  if (axis === 'color.bg' || axis === 'color.border' || axis === 'radius' || axis === 'shadow') return 'surface'
  if (axis === 'color.text' || axis === 'type.size' || axis === 'type.weight' || axis === 'type.leading') {
    return 'text'
  }
  return 'surface'
}

function mapCallOf(node: ts.Node, sf: ts.SourceFile): string | null {
  const parent = node.parent
  if (!parent || !ts.isCallExpression(parent)) return null
  const expr = parent.expression
  if (!ts.isPropertyAccessExpression(expr) || expr.name.text !== 'map') return null
  return expr.expression.getText(sf).replace(/\s+/g, ' ').slice(0, 80)
}

function classAttrSpan(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): { attrStart: number; attrEnd: number; attrKind: 'string' | 'template'; literal: string } | null {
  const attr = opening.attributes.properties.find(
    (prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText(sf) === 'className',
  )
  if (!attr?.initializer) return null
  if (ts.isStringLiteral(attr.initializer)) {
    return {
      attrStart: attr.initializer.getStart(sf) + 1,
      attrEnd: attr.initializer.getEnd() - 1,
      attrKind: 'string',
      literal: attr.initializer.text,
    }
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return {
        attrStart: expr.getStart(sf) + 1,
        attrEnd: expr.getEnd() - 1,
        attrKind: 'string',
        literal: expr.text,
      }
    }
    if (ts.isTemplateExpression(expr)) {
      return {
        attrStart: expr.head.getStart(sf) + 1,
        attrEnd: expr.head.getEnd() - (expr.templateSpans.length > 0 ? 2 : 1),
        attrKind: 'template',
        literal: expr.head.text,
      }
    }
  }
  return null
}

function propDefaultTarget(
  sf: ts.SourceFile,
  file: string,
  propName: string,
  component: string,
  allowedValues: string[],
): LabPatchTarget | null {
  let found: LabPatchTarget | null = null
  const visit = (node: ts.Node) => {
    if (found) return
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && node.name.text === propName && node.initializer) {
      if (ts.isStringLiteralLike(node.initializer) && allowedValues.includes(node.initializer.text)) {
        found = {
          kind: 'prop-value',
          file,
          line: sf.getLineAndCharacterOfPosition(node.initializer.getStart(sf)).line + 1,
          start: node.initializer.getStart(sf) + 1,
          end: node.initializer.getEnd() - 1,
          component,
          prop: propName,
          propMode: 'default-param',
          currentValue: node.initializer.text,
        }
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

function isPureTextElement(node: ts.JsxElement, sf: ts.SourceFile): { text: string; start: number; end: number } | null {
  const nonEmpty = node.children.filter((child) => {
    if (ts.isJsxText(child)) return child.getText(sf).trim().length > 0
    return true
  })
  if (nonEmpty.length !== 1) return null
  const only = nonEmpty[0]
  if (ts.isJsxText(only)) {
    const raw = only.getText(sf)
    const trimmed = raw.replace(/\s+/g, ' ').trim()
    if (trimmed.length < 2 || trimmed.length > 90 || !/[A-Za-z]/.test(trimmed)) return null
    if (trimmed.includes('&apos;') || trimmed.includes('&quot;') || trimmed.includes('&amp;')) return null
    const leading = raw.match(/^\s*/)?.[0].length ?? 0
    const trailing = raw.match(/\s*$/)?.[0].length ?? 0
    const start = only.getStart(sf) + leading
    const end = only.getEnd() - trailing
    if (end <= start) return null
    return { text: trimmed, start, end }
  }
  if (ts.isJsxExpression(only) && only.expression && ts.isStringLiteral(only.expression)) {
    const text = only.expression.text.trim()
    if (text.length < 2 || text.length > 90 || !/[A-Za-z]/.test(text)) return null
    return {
      text,
      start: only.expression.getStart(sf) + 1,
      end: only.expression.getEnd() - 1,
    }
  }
  return null
}

function copyRoleLabel(tag: string, attrName?: string): string {
  if (attrName === 'placeholder') return 'placeholder'
  if (attrName === 'title') return 'tooltip'
  if (attrName === 'aria-label') return 'aria label'
  if (/^h[1-6]$/.test(tag)) return 'heading'
  if (tag === 'button' || tag === 'Button') return 'button copy'
  if (tag === 'label' || tag === 'Label') return 'label copy'
  return 'copy'
}

const KNOB_NAME_RE = /(?:SIZE|LIMIT|MAX|MIN|COUNT|COLUMNS|COLS|STEP|DELAY|DEBOUNCE|TIMEOUT|THRESHOLD|PER_PAGE)/i

function knobBounds(name: string, value: number): { min: number; max: number; step: number } {
  if (/DEBOUNCE|DELAY|TIMEOUT/i.test(name)) {
    return { min: 0, max: Math.max(2000, value * 2), step: 50 }
  }
  if (/SIZE|LIMIT|MAX|COUNT|COLS|COLUMNS|PER_PAGE/i.test(name)) {
    return { min: 1, max: Math.max(24, value * 3), step: 1 }
  }
  return { min: 0, max: Math.max(50, value * 2), step: 1 }
}

const GRID_COL_OPTIONS = [
  { value: 'grid-cols-1', label: '1 col' },
  { value: 'grid-cols-2', label: '2 cols' },
  { value: 'grid-cols-3', label: '3 cols' },
  { value: 'grid-cols-4', label: '4 cols' },
]

const MAX_W_OPTIONS = [
  { value: 'max-w-sm', label: 'sm' },
  { value: 'max-w-md', label: 'md' },
  { value: 'max-w-lg', label: 'lg' },
  { value: 'max-w-xl', label: 'xl' },
  { value: 'max-w-2xl', label: '2xl' },
]

export function collectLabExtraction(
  source: string,
  file: string,
): { nodes: LabNode[]; stampSites: LabStampSite[] } {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file))
  const styleSites = collectStyleSites(source, file)
  const styleByOpen = new Map(styleSites.map((site) => [site.openStart, site]))
  const nodes: LabNode[] = []
  const stampsByOpen = new Map<number, LabStampSite>()
  const counts = new Map<string, number>()

  function nextId(prefix: string, filePath: string, line: number, tag: string): string {
    const key = `${prefix}:${filePath}:${line}:${tag}`
    const occurrence = counts.get(key) ?? 0
    counts.set(key, occurrence + 1)
    return `lab:${prefix}:${shortHash(`${key}:${occurrence}`)}`
  }

  function ensureStamp(openStart: number): LabStampSite {
    const existing = stampsByOpen.get(openStart)
    if (existing) return existing
    const site: LabStampSite = { openStart }
    stampsByOpen.set(openStart, site)
    return site
  }

  function visit(node: ts.Node, owner: string, repeat: Repeat) {
    let nextOwner = owner
    let nextRepeat = repeat
    if (ts.isFunctionLike(node)) {
      const name = functionName(node)
      nextOwner = owner === 'module' ? name : `${owner}.${name}`
      const mapped = mapCallOf(node, sf)
      if (mapped) nextRepeat = { kind: 'map', expression: mapped }
    }

    // 1. Named numeric constants that shape UI density / behavior (e.g. PAGE_SIZE = 6)
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isNumericLiteral(node.initializer) &&
      KNOB_NAME_RE.test(node.name.text)
    ) {
      const name = node.name.text
      const numeric = Number(node.initializer.text)
      if (Number.isFinite(numeric)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        const bounds = knobBounds(name, numeric)
        const comp = componentName(
          nextOwner === 'module'
            ? path.basename(file, path.extname(file)) === 'index'
              ? path.basename(path.dirname(file))
              : path.basename(file, path.extname(file))
            : nextOwner,
        )
        nodes.push({
          id: nextId('knob', file, line, name),
          kind: 'knob',
          file,
          line,
          owner: nextOwner,
          tag: name,
          intrinsic: false,
          label: `${comp} ${name.toLowerCase().replace(/_/g, ' ')}`,
          summary: `const ${name} = ${numeric}`,
          role: 'control',
          repeat: nextRepeat,
          axes: [],
          classLiteral: null,
          propBindings: [],
          knobName: name,
          knobValue: numeric,
          knobMin: bounds.min,
          knobMax: bounds.max,
          knobStep: bounds.step,
          patchTargets: [
            {
              kind: 'constant-knob',
              file,
              line,
              start: node.initializer.getStart(sf),
              end: node.initializer.getEnd(),
              name,
              valueType: 'number',
              currentValue: numeric,
            },
          ],
        })
      }
    }

    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null

    if (opening) {
      const openStart = opening.getStart(sf)
      const tag = tagText(opening.tagName, sf)
      const line = sf.getLineAndCharacterOfPosition(openStart).line + 1
      const comp = componentName(nextOwner)
      const styleSite = styleByOpen.get(openStart)
      const attrSpan = classAttrSpan(opening, sf)

      // 2. Style & Prop-Map sites (synced with personalize site IDs)
      if (styleSite) {
        const stamp = ensureStamp(openStart)
        stamp.labNodeId = styleSite.id
        if (styleSite.axes.length > 0 || styleSite.propBindings.length > 0) {
          stamp.personalizeNodeId = styleSite.id
        }

        for (const binding of styleSite.propBindings) {
          const defaultTarget = propDefaultTarget(sf, file, binding.prop, comp, binding.values)
          nodes.push({
            id: styleSite.id,
            kind: 'prop',
            file,
            line,
            owner: nextOwner,
            tag,
            intrinsic: isIntrinsic(tag),
            label: `${comp} ${binding.prop}`,
            summary: `prop ${binding.prop} (${binding.values.join(' | ')})`,
            role: inferRole(tag, nextOwner, binding.covers[0]),
            repeat: nextRepeat,
            axis: binding.covers[0],
            axes: binding.covers,
            classLiteral: styleSite.classLiteral,
            propBindings: [binding],
            patchTargets: defaultTarget ? [defaultTarget] : [],
          })
        }

        for (const axis of styleSite.axes) {
          if (styleSite.propBindings.some((binding) => binding.covers.includes(axis))) continue
          if (axis === 'radius' && isFullRadius(styleSite.classLiteral ?? '')) continue
          const patchTargets: LabPatchTarget[] = attrSpan
            ? [
                {
                  kind: 'class-axis',
                  file,
                  line,
                  attrStart: attrSpan.attrStart,
                  attrEnd: attrSpan.attrEnd,
                  attrKind: attrSpan.attrKind,
                  axis,
                  currentClassLiteral: attrSpan.literal,
                },
              ]
            : []
          nodes.push({
            id: styleSite.id,
            kind: 'style',
            file,
            line,
            owner: nextOwner,
            tag,
            intrinsic: isIntrinsic(tag),
            label: `${comp} ${AXIS_LABEL[axis]}`,
            summary: `${tag} className (${styleSite.classLiteral ?? ''})`,
            role: inferRole(tag, nextOwner, axis),
            repeat: nextRepeat,
            axis,
            axes: [axis],
            classLiteral: styleSite.classLiteral,
            propBindings: [],
            patchTargets,
          })
        }

        // Layout density tokens (grid-cols-* / max-w-*)
        if (attrSpan) {
          const tokens = classTokens(attrSpan.literal)
          const gridCol = tokens.find((token) => /^grid-cols-[1-4]$/.test(token))
          if (gridCol) {
            nodes.push({
              id: styleSite.id,
              kind: 'layout',
              file,
              line,
              owner: nextOwner,
              tag,
              intrinsic: isIntrinsic(tag),
              label: `${comp} columns`,
              summary: `layout ${gridCol}`,
              role: 'surface',
              repeat: nextRepeat,
              axes: [],
              classLiteral: attrSpan.literal,
              propBindings: [],
              layoutKind: 'grid-cols',
              layoutOptions: GRID_COL_OPTIONS,
              patchTargets: [
                {
                  kind: 'layout-class',
                  file,
                  line,
                  attrStart: attrSpan.attrStart,
                  attrEnd: attrSpan.attrEnd,
                  attrKind: attrSpan.attrKind,
                  layoutKind: 'grid-cols',
                  currentClassLiteral: attrSpan.literal,
                },
              ],
            })
          }
          const maxW = tokens.find((token) => /^max-w-(?:sm|md|lg|xl|2xl)$/.test(token))
          if (maxW) {
            nodes.push({
              id: styleSite.id,
              kind: 'layout',
              file,
              line,
              owner: nextOwner,
              tag,
              intrinsic: isIntrinsic(tag),
              label: `${comp} max width`,
              summary: `container ${maxW}`,
              role: 'surface',
              repeat: nextRepeat,
              axes: [],
              classLiteral: attrSpan.literal,
              propBindings: [],
              layoutKind: 'max-width',
              layoutOptions: MAX_W_OPTIONS,
              patchTargets: [
                {
                  kind: 'layout-class',
                  file,
                  line,
                  attrStart: attrSpan.attrStart,
                  attrEnd: attrSpan.attrEnd,
                  attrKind: attrSpan.attrKind,
                  layoutKind: 'max-width',
                  currentClassLiteral: attrSpan.literal,
                },
              ],
            })
          }
        }
      }

      // 3. UI Copy (direct text inside element or UI string attributes)
      if (ts.isJsxElement(node) && !['svg', 'path', 'circle', 'rect', 'line'].includes(tag.toLowerCase())) {
        const pure = isPureTextElement(node, sf)
        if (pure) {
          const copyId = nextId('copy', file, line, tag)
          const stamp = ensureStamp(openStart)
          if (!stamp.copyId) stamp.copyId = copyId
          nodes.push({
            id: copyId,
            kind: 'copy',
            file,
            line,
            owner: nextOwner,
            tag,
            intrinsic: isIntrinsic(tag),
            label: `${comp} ${copyRoleLabel(tag)}`,
            summary: `"${pure.text}"`,
            role: 'text',
            repeat: nextRepeat,
            axes: [],
            classLiteral: null,
            propBindings: [],
            copyText: pure.text,
            patchTargets: [
              {
                kind: 'copy-text',
                file,
                line,
                start: pure.start,
                end: pure.end,
                copyMode: 'jsx-text',
                currentText: pure.text,
              },
            ],
          })
        }
      }

      for (const prop of opening.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !prop.initializer || !ts.isStringLiteral(prop.initializer)) continue
        const attrName = prop.name.getText(sf)
        if (attrName !== 'placeholder' && attrName !== 'title' && attrName !== 'aria-label') continue
        const text = prop.initializer.text.trim()
        if (!text) continue
        const copyId = nextId('attr', file, line, attrName)
        const stamp = ensureStamp(openStart)
        stamp.copyAttrs = [...(stamp.copyAttrs ?? []), { attr: attrName, id: copyId }]
        nodes.push({
          id: copyId,
          kind: 'copy',
          file,
          line,
          owner: nextOwner,
          tag,
          intrinsic: isIntrinsic(tag),
          label: `${comp} ${copyRoleLabel(tag, attrName)}`,
          summary: `${attrName}="${text}"`,
          role: 'control',
          repeat: nextRepeat,
          axes: [],
          classLiteral: null,
          propBindings: [],
          copyText: text,
          copyAttr: attrName,
          patchTargets: [
            {
              kind: 'copy-text',
              file,
              line,
              start: prop.initializer.getStart(sf) + 1,
              end: prop.initializer.getEnd() - 1,
              copyMode: 'attr-string',
              attrName,
              currentText: text,
            },
          ],
        })
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextOwner, nextRepeat))
  }

  visit(sf, 'module', { kind: 'once' })
  return { nodes, stampSites: [...stampsByOpen.values()] }
}

export function inventoryLabForFrame(root: string, frameName: string): LabInventory {
  const files = componentClosure(root, frameName)
  const nodes: LabNode[] = []
  const chunks: string[] = []
  for (const file of files) {
    const absolute = path.join(root, file)
    if (!existsSync(absolute)) continue
    const source = readFileSync(absolute, 'utf8')
    chunks.push(source)
    nodes.push(...collectLabExtraction(source, file).nodes)
  }
  return {
    schemaVersion: 1,
    frame: frameName,
    sourceFingerprint: shortHash(chunks.join('\n--\n')),
    files,
    nodes,
  }
}

export function parseControllableStyleAxes(className: string): StyleAxis[] {
  const axes = parseAxes(className)
  return STYLE_AXES.filter((axis) => axes.includes(axis))
}
