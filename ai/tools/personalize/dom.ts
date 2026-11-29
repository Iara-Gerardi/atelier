import type { ControlSpec, Measure, PersonalizeValues, StyleNode } from './schema'
import { AXIS_CSS, declarationsFromClasses, cssValue, type StyleAxis } from './tailwind'

const APPLIED = 'data-personalize-applied'

function escapeAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

export function measureMountedFrame(
  root: HTMLElement,
  nodes: StyleNode[],
): { measures: Measure[]; frameArea: number } {
  const frameRect = root.getBoundingClientRect()
  const frameArea = Math.max(frameRect.width * frameRect.height, 1)
  const measures = nodes.map((node) => {
    const elements = [...root.querySelectorAll<HTMLElement>(`[data-personalize-node="${escapeAttr(node.id)}"]`)]
    const boxes = elements
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
    const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0)
    const computed: Partial<Record<StyleAxis, string>> = {}
    const first = elements[0]
    if (first) {
      const style = getComputedStyle(first)
      for (const axis of node.axes) {
        const css = AXIS_CSS[axis]
        const raw = style.getPropertyValue(css)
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

function elementsFor(root: HTMLElement, members: string[]): HTMLElement[] {
  return members.flatMap((id) => [...root.querySelectorAll<HTMLElement>(`[data-personalize-node="${escapeAttr(id)}"]`)])
}

function mark(element: HTMLElement, prop: string) {
  const current = (element.getAttribute(APPLIED) ?? '').split(',').filter(Boolean)
  if (!current.includes(prop)) current.push(prop)
  element.setAttribute(APPLIED, current.join(','))
}

export function clearPersonalization(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(`[${APPLIED}]`).forEach((element) => {
    for (const prop of (element.getAttribute(APPLIED) ?? '').split(',').filter(Boolean)) {
      element.style.removeProperty(prop)
    }
    element.removeAttribute(APPLIED)
  })
}

function paint(element: HTMLElement, prop: string, value: string) {
  element.style.setProperty(prop, value)
  mark(element, prop)
}

export function applyPersonalization(root: HTMLElement, controls: ControlSpec[], values: PersonalizeValues) {
  clearPersonalization(root)
  for (const control of controls) {
    const value = values[control.id]
    if (value === undefined || value === control.default) continue
    const targets = elementsFor(root, control.members)
    if (control.widget === 'segmented' && control.binding.valueMap && control.binding.commit === 'existing-prop') {
      const classes = control.binding.valueMap[String(value)] ?? ''
      const declarations = declarationsFromClasses(classes, control.axes)
      for (const element of targets) {
        for (const [prop, declared] of declarations) paint(element, prop, declared)
      }
      continue
    }
    const declared = cssValue(control.axis, value)
    const prop = AXIS_CSS[control.axis]
    for (const element of targets) paint(element, prop, declared)
  }
}

export function highlightGroup(root: HTMLElement, members: string[] | null) {
  root.querySelectorAll<HTMLElement>('[data-personalize-hot]').forEach((element) => {
    element.removeAttribute('data-personalize-hot')
  })
  if (!members) return
  for (const element of elementsFor(root, members)) element.setAttribute('data-personalize-hot', 'true')
}
