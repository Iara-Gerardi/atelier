import type { LabControl, LabMeasure, LabNode, LabValues } from './schema'
import { AXIS_CSS, cssValue, declarationsFromClasses, type StyleAxis } from './palette'

const APPLIED_STYLE = 'data-lab-applied'
const ORIG_TEXT = 'data-lab-orig-text'
const ORIG_ATTR_PREFIX = 'data-lab-orig-attr-'

const MAX_WIDTH_REM: Record<string, string> = {
  'max-w-sm': '24rem',
  'max-w-md': '28rem',
  'max-w-lg': '32rem',
  'max-w-xl': '36rem',
  'max-w-2xl': '42rem',
}

function escapeAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

function findElementsForNode(root: HTMLElement, node: LabNode): HTMLElement[] {
  if (node.kind === 'copy') {
    if (node.copyAttr) {
      const target = `${node.copyAttr}=${node.id}`
      return [...root.querySelectorAll<HTMLElement>('[data-lab-attr]')].filter((el) =>
        (el.getAttribute('data-lab-attr') ?? '').split(';').includes(target),
      )
    }
    return [...root.querySelectorAll<HTMLElement>(`[data-lab-copy="${escapeAttr(node.id)}"]`)]
  }
  return [...root.querySelectorAll<HTMLElement>(`[data-lab-node="${escapeAttr(node.id)}"]`)]
}

export function measureLabFrame(
  root: HTMLElement,
  nodes: LabNode[],
): { measures: LabMeasure[]; frameArea: number } {
  const frameRect = root.getBoundingClientRect()
  const frameArea = Math.max(frameRect.width * frameRect.height, 1)
  const measures = nodes.map((node) => {
    if (node.kind === 'knob') {
      return {
        nodeId: node.id,
        instances: 1,
        areaRatio: 0.15,
        visible: true,
        computed: {},
      }
    }
    const elements = findElementsForNode(root, node)
    const boxes = elements
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
    const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0)
    const computed: Partial<Record<StyleAxis, string>> = {}
    const first = elements[0]
    if (first) {
      const style = getComputedStyle(first)
      for (const axis of node.axes) {
        const raw = style.getPropertyValue(AXIS_CSS[axis])
        if (raw) computed[axis] = raw.trim()
      }
      for (const binding of node.propBindings) {
        for (const axis of binding.covers) {
          if (computed[axis]) continue
          const raw = style.getPropertyValue(AXIS_CSS[axis])
          if (raw) computed[axis] = raw.trim()
        }
      }
    }
    return {
      nodeId: node.id,
      instances: elements.length,
      areaRatio: area / frameArea,
      visible: boxes.length > 0,
      computed,
    }
  })
  return { measures, frameArea }
}

function elementsByIds(root: HTMLElement, members: string[], copyMembers: string[]): HTMLElement[] {
  const out: HTMLElement[] = []
  const seen = new Set<HTMLElement>()
  const push = (el: HTMLElement) => {
    if (seen.has(el)) return
    seen.add(el)
    out.push(el)
  }
  for (const id of members) {
    root.querySelectorAll<HTMLElement>(`[data-lab-node="${escapeAttr(id)}"]`).forEach(push)
  }
  for (const id of copyMembers) {
    root.querySelectorAll<HTMLElement>(`[data-lab-copy="${escapeAttr(id)}"]`).forEach(push)
    root.querySelectorAll<HTMLElement>('[data-lab-attr]').forEach((el) => {
      const pairs = (el.getAttribute('data-lab-attr') ?? '').split(';')
      if (pairs.some((pair) => pair.endsWith(`=${id}`))) push(el)
    })
  }
  return out
}

function markStyle(element: HTMLElement, prop: string) {
  const current = (element.getAttribute(APPLIED_STYLE) ?? '').split(',').filter(Boolean)
  if (!current.includes(prop)) current.push(prop)
  element.setAttribute(APPLIED_STYLE, current.join(','))
}

function paintStyle(element: HTMLElement, prop: string, value: string) {
  element.style.setProperty(prop, value)
  markStyle(element, prop)
}

export function clearLabOverrides(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(`[${APPLIED_STYLE}]`).forEach((element) => {
    for (const prop of (element.getAttribute(APPLIED_STYLE) ?? '').split(',').filter(Boolean)) {
      element.style.removeProperty(prop)
    }
    element.removeAttribute(APPLIED_STYLE)
  })
  root.querySelectorAll<HTMLElement>(`[${ORIG_TEXT}]`).forEach((element) => {
    const original = element.getAttribute(ORIG_TEXT)
    if (original !== null) element.textContent = original
    element.removeAttribute(ORIG_TEXT)
  })
  root.querySelectorAll<HTMLElement>('[data-lab-attr]').forEach((element) => {
    for (const attr of [...element.attributes]) {
      if (!attr.name.startsWith(ORIG_ATTR_PREFIX)) continue
      const targetAttr = attr.name.slice(ORIG_ATTR_PREFIX.length)
      element.setAttribute(targetAttr, attr.value)
      element.removeAttribute(attr.name)
    }
  })
}

export function applyLabOverrides(
  root: HTMLElement,
  controls: LabControl[],
  values: LabValues,
  options: { compareOriginal?: boolean } = {},
) {
  clearLabOverrides(root)
  if (options.compareOriginal) return

  for (const control of controls) {
    const value = values[control.id]
    if (value === undefined || value === control.default) continue

    if (control.kind === 'knob') continue

    const targets = elementsByIds(root, control.members, control.copyMembers)

    if (control.kind === 'copy') {
      const nextText = String(value)
      const attrTarget = control.patchTargets.find(
        (target) => target.kind === 'copy-text' && target.copyMode === 'attr-string',
      )
      if (attrTarget && attrTarget.kind === 'copy-text' && attrTarget.attrName) {
        const attrName = attrTarget.attrName
        const origKey = `${ORIG_ATTR_PREFIX}${attrName}`
        for (const element of targets) {
          if (!element.hasAttribute(origKey)) {
            element.setAttribute(origKey, element.getAttribute(attrName) ?? '')
          }
          element.setAttribute(attrName, nextText)
        }
      } else {
        for (const element of targets) {
          if (!element.hasAttribute(ORIG_TEXT)) {
            element.setAttribute(ORIG_TEXT, element.textContent ?? '')
          }
          element.textContent = nextText
        }
      }
      continue
    }

    if (control.kind === 'layout') {
      const token = String(value)
      const colMatch = token.match(/^grid-cols-(\d+)$/)
      if (colMatch) {
        for (const element of targets) {
          paintStyle(element, 'display', 'grid')
          paintStyle(element, 'grid-template-columns', `repeat(${colMatch[1]}, minmax(0, 1fr))`)
        }
      } else if (MAX_WIDTH_REM[token]) {
        for (const element of targets) {
          paintStyle(element, 'max-width', MAX_WIDTH_REM[token])
        }
      }
      continue
    }

    if (control.widget === 'segmented' && control.binding?.valueMap && control.binding.commit === 'existing-prop') {
      const classes = control.binding.valueMap[String(value)] ?? ''
      const declarations = declarationsFromClasses(classes, control.axes)
      for (const element of targets) {
        for (const [prop, declared] of declarations) paintStyle(element, prop, declared)
      }
      continue
    }

    if (control.axis) {
      const declared = cssValue(control.axis, typeof value === 'boolean' ? String(value) : value)
      const prop = AXIS_CSS[control.axis]
      for (const element of targets) paintStyle(element, prop, declared)
    }
  }
}

export function highlightLabGroup(
  root: HTMLElement,
  members: string[],
  copyMembers: string[],
) {
  root.querySelectorAll<HTMLElement>('[data-lab-hot]').forEach((element) => {
    element.removeAttribute('data-lab-hot')
  })
  if (members.length === 0 && copyMembers.length === 0) return
  for (const element of elementsByIds(root, members, copyMembers)) {
    element.setAttribute('data-lab-hot', 'true')
  }
}
