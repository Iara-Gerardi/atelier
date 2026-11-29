import type {
  Binding,
  ControlSpec,
  Group,
  Impact,
  Measure,
  PersonalizeSession,
  PlanOptions,
  Role,
  StyleInventory,
  StyleNode,
} from './schema'
import type { StyleAxis } from './tailwind'
import {
  AXIS_LABEL,
  DEFAULT_CONTROLLABLE_AXES,
  defaultFor,
  normalizeComputed,
  sliderArgs,
} from './tailwind'

const ROLE_WEIGHT: Record<Role, number> = {
  surface: 1,
  text: 0.9,
  accent: 0.85,
  control: 0.8,
  media: 0.5,
  chrome: 0.4,
}

const AXIS_PREFERENCE: StyleAxis[] = [
  'color.bg',
  'color.text',
  'color.border',
  'type.size',
  'radius',
  'space.gap',
  'type.weight',
  'space.padding',
  'space.margin',
  'type.leading',
  'shadow',
]

function componentName(owner: string): string {
  const parts = owner.split('.').filter((part) => part !== 'module' && part !== 'anonymous')
  return parts[parts.length - 1] ?? owner
}

export function classifyBinding(node: StyleNode, axis: StyleAxis): Binding {
  const prop = node.propBindings.find((binding) => binding.covers.includes(axis))
  const component = componentName(node.owner)
  if (prop) {
    return {
      preview: 'element',
      commit: 'existing-prop',
      passDown: true,
      component,
      prop: prop.prop,
      valueMap: prop.map,
      reason: `${component}.${prop.prop} already maps to these classes`,
    }
  }
  if (node.intrinsic) {
    return {
      preview: 'element',
      commit: 'element-class',
      passDown: false,
      reason: 'The class is a literal on this element',
    }
  }
  return {
    preview: 'element',
    commit: 'new-prop',
    passDown: false,
    component,
    reason: `${component} does not expose this axis, so the control paints the element`,
  }
}

function inferRole(node: StyleNode, axis: StyleAxis): Role {
  const tag = node.tag.toLowerCase()
  const owner = node.owner.toLowerCase()
  if (tag === 'img' || tag === 'svg') return 'media'
  if (tag === 'button' || tag === 'a' || owner.includes('button')) return 'control'
  if (/^h[1-6]$/.test(tag)) return 'text'
  if (owner.includes('badge')) return 'accent'
  if (owner.includes('pagination')) return 'chrome'
  if (axis === 'color.bg' || axis === 'color.border' || axis === 'radius' || axis === 'shadow') return 'surface'
  if (axis === 'color.text' || axis === 'type.size' || axis === 'type.weight' || axis === 'type.leading') {
    return 'text'
  }
  return 'chrome'
}

function slug(label: string, used: Set<string>): string {
  const base = `group:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)}`
  let id = base || 'group:control'
  let n = 2
  while (used.has(id)) {
    id = `${base}-${n}`
    n += 1
  }
  used.add(id)
  return id
}

function emptyImpact(role: Role): Impact {
  return { score: 0, area: 0, repeat: 0, role: ROLE_WEIGHT[role] }
}

export function clusterGroups(nodes: StyleNode[]): Group[] {
  const groups: Group[] = []
  const used = new Set<string>()
  const buckets = new Map<string, Group>()

  function take(key: string, draft: Omit<Group, 'id' | 'impact'>): Group {
    const existing = buckets.get(key)
    if (existing) {
      for (const member of draft.members) {
        if (!existing.members.includes(member)) existing.members.push(member)
      }
      for (const source of draft.sources) {
        if (!existing.sources.includes(source)) existing.sources.push(source)
      }
      return existing
    }
    const group: Group = { ...draft, id: slug(draft.label, used), impact: emptyImpact(draft.role) }
    buckets.set(key, group)
    groups.push(group)
    return group
  }

  for (const node of nodes) {
    const source = `${node.file}:${node.line}`
    const seenProps = new Set<string>()
    for (const binding of node.propBindings) {
      if (seenProps.has(binding.prop)) continue
      seenProps.add(binding.prop)
      const axis = binding.covers[0]
      if (!axis) continue
      const role = inferRole(node, axis)
      const component = componentName(node.owner)
      take(
        ['prop', node.owner, node.tag, binding.prop, node.repeat.kind, node.repeat.expression ?? ''].join('|'),
        {
          label: `${component} ${binding.prop}`,
          owner: node.owner,
          axis,
          axes: binding.covers,
          role,
          members: [node.id],
          sources: [source],
          sample: binding.map[binding.values[0] ?? ''] ?? node.classLiteral ?? '',
          binding: classifyBinding(node, axis),
        },
      )
    }

    for (const axis of node.axes) {
      if (node.propBindings.some((binding) => binding.covers.includes(axis))) continue
      const role = inferRole(node, axis)
      const component = componentName(node.owner)
      take(
        ['axis', node.owner, node.tag, node.classLiteral ?? '', axis, node.repeat.kind, node.repeat.expression ?? ''].join('|'),
        {
          label: `${component} ${AXIS_LABEL[axis]}`,
          owner: node.owner,
          axis,
          axes: [axis],
          role,
          members: [node.id],
          sources: [source],
          sample: node.classLiteral ?? '',
          binding: classifyBinding(node, axis),
        },
      )
    }

    if (node.layout.length > 0) {
      const component = componentName(node.owner)
      take(['layout', node.owner, node.tag, node.classLiteral ?? '', node.layout.join(' ')].join('|'), {
        label: `${component} layout`,
        owner: node.owner,
        axis: 'space.gap',
        axes: [],
        role: 'chrome',
        members: [node.id],
        sources: [source],
        sample: node.layout.join(' '),
        binding: {
          preview: 'element',
          commit: 'element-class',
          passDown: false,
          reason: node.layout.join(' '),
        },
        rejected: 'layout',
      })
    }
  }

  return groups
}

export function scoreGroup(group: Group, measures: Measure[], frameArea: number): Group {
  const role = ROLE_WEIGHT[group.role]
  if (group.rejected === 'layout') {
    return { ...group, impact: { score: 0, area: 0, repeat: 0, role } }
  }
  const safeFrame = Math.max(frameArea, 1)
  const related = measures.filter((measure) => group.members.includes(measure.nodeId))
  const instances = related.reduce((sum, measure) => sum + measure.instances, 0)
  const visible = related.some((measure) => measure.visible)
  if (!visible || instances === 0) {
    return { ...group, rejected: group.rejected ?? 'hidden', impact: { score: 0, area: 0, repeat: 0, role } }
  }
  const area = Math.min(1, related.reduce((sum, measure) => sum + measure.areaRatio, 0) * (safeFrame / safeFrame))
  const repeat = Math.min(instances, 8) / 8
  const score = 0.45 * area + 0.25 * repeat + 0.3 * role
  return { ...group, impact: { score, area, repeat, role } }
}

function measuredDefault(group: Group, measures: Measure[]): string | number {
  if (group.binding.commit === 'existing-prop') {
    const values = group.binding.valueMap ? Object.keys(group.binding.valueMap) : []
    const preferred = values.find((value) => value === 'default' || value === 'primary') ?? values[0]
    return preferred ?? ''
  }
  for (const measure of measures) {
    if (!group.members.includes(measure.nodeId)) continue
    const raw = measure.computed[group.axis]
    if (!raw) continue
    const normalized = normalizeComputed(group.axis, raw)
    if (normalized !== null) return normalized
  }
  return defaultFor(group.axis, group.sample)
}

function controlFor(group: Group, measures: Measure[]): ControlSpec {
  const fallback = measuredDefault(group, measures)
  const base = {
    id: `control:${group.id.replace(/^group:/, '')}`,
    groupId: group.id,
    label: group.label,
    axis: group.axis,
    axes: group.axes,
    members: group.members,
    instances: measures
      .filter((measure) => group.members.includes(measure.nodeId))
      .reduce((sum, measure) => sum + measure.instances, 0),
    score: group.impact.score,
    binding: group.binding,
    sources: group.sources,
    sample: group.sample,
  }
  if (group.binding.commit === 'existing-prop' && group.binding.valueMap) {
    const options = Object.keys(group.binding.valueMap).map((value) => ({ value, label: value }))
    return {
      ...base,
      widget: 'segmented',
      args: { options },
      default: String(fallback),
    }
  }
  if (group.axis === 'type.weight') {
    const options = [400, 500, 600, 700].map((value) => ({ value: String(value), label: String(value) }))
    return { ...base, widget: 'segmented', args: { options }, default: Number(fallback) || 400 }
  }
  if (group.axis.startsWith('color.')) {
    const color = String(fallback)
    return { ...base, widget: 'color', args: { fallback: color }, default: color }
  }
  const current = typeof fallback === 'number' ? fallback : defaultFor(group.axis, group.sample)
  const numeric = typeof current === 'number' ? current : 16
  return { ...base, widget: 'slider', args: sliderArgs(group.axis, numeric), default: numeric }
}

function diversify(ranked: Group[], maxControls: number): Group[] {
  const byOwner = new Map<string, Group[]>()
  for (const group of ranked) {
    const list = byOwner.get(group.owner) ?? []
    list.push(group)
    byOwner.set(group.owner, list)
  }
  for (const list of byOwner.values()) {
    list.sort((a, b) => {
      const propBias =
        Number(b.binding.commit === 'existing-prop') - Number(a.binding.commit === 'existing-prop')
      if (propBias !== 0) return propBias
      return b.impact.score - a.impact.score || AXIS_PREFERENCE.indexOf(a.axis) - AXIS_PREFERENCE.indexOf(b.axis)
    })
  }
  const owners = [...byOwner.entries()].sort((a, b) => b[1][0].impact.score - a[1][0].impact.score)
  const primary = owners.map(([, list]) => list[0]).filter((group): group is Group => Boolean(group))
  const extra = owners
    .flatMap(([, list]) => list.slice(1))
    .sort((a, b) => b.impact.score - a.impact.score || AXIS_PREFERENCE.indexOf(a.axis) - AXIS_PREFERENCE.indexOf(b.axis))
  return [...primary, ...extra].slice(0, maxControls)
}

export function planControls(groups: Group[], measures: Measure[], options: PlanOptions = {}): ControlSpec[] {
  const allowed = new Set(options.axes ?? DEFAULT_CONTROLLABLE_AXES)
  const minScore = options.minScore ?? 0.15
  const maxControls = options.maxControls ?? 6
  const ranked = groups
    .filter((group) => !group.rejected && group.axes.some((axis) => allowed.has(axis)) && group.impact.score >= minScore)
    .sort(
      (a, b) => b.impact.score - a.impact.score || AXIS_PREFERENCE.indexOf(a.axis) - AXIS_PREFERENCE.indexOf(b.axis),
    )
  return diversify(ranked, maxControls).map((group) => controlFor(group, measures))
}

export function buildPersonalizeSession(args: {
  inventory: StyleInventory
  measures: Measure[]
  frameArea: number
  state: string
  variants: Record<string, string>
  options?: PlanOptions
}): PersonalizeSession {
  const scored = clusterGroups(args.inventory.nodes).map((group) => scoreGroup(group, args.measures, args.frameArea))
  const minScore = args.options?.minScore ?? 0.15
  const marked = scored.map((group) =>
    !group.rejected && group.impact.score < minScore ? { ...group, rejected: 'below-min-score' as const } : group,
  )
  const controls = planControls(marked, args.measures, args.options)
  const chosen = new Set(controls.map((control) => control.groupId))
  const skipped = marked.filter((group) => group.rejected && !chosen.has(group.id))
  const hidden = skipped.filter((group) => group.rejected === 'hidden')
  const listed = [
    ...skipped
      .filter((group) => group.rejected === 'layout')
      .map((group) => ({ id: group.id, label: group.label, reason: group.binding.reason })),
    ...skipped
      .filter((group) => group.rejected === 'below-min-score')
      .map((group) => ({ id: group.id, label: group.label, reason: 'Below the score cutoff' })),
    ...(hidden.length > 0
      ? [{ id: 'hidden', label: `${hidden.length} groups hidden in this state`, reason: 'Not painted by the current state' }]
      : []),
  ]
  return {
    schemaVersion: 1,
    frame: args.inventory.frame,
    state: args.state,
    variants: args.variants,
    sourceFingerprint: args.inventory.sourceFingerprint,
    controls,
    rejected: listed.slice(0, 12),
  }
}
