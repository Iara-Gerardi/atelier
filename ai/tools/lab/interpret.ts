import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadEnvConfig } from '@next/env'
import { z } from 'zod'
import type { Role } from '../personalize/schema'
import { DEFAULT_JEV_MODEL } from '../state-manifest/review'
import {
  DEFAULT_CONTROLLABLE_AXES,
  classTokens,
  defaultFor,
  normalizeComputed,
  resolveColorDefault,
  sliderArgs,
  type StyleAxis,
} from './palette'
import type {
  LabControl,
  LabInventory,
  LabKind,
  LabMeasure,
  LabNode,
  LabPatchTarget,
  LabPreset,
  LabSession,
} from './schema'

const TYPESAFE_SYSTEM_ONE_URL = 'https://api.typesafe.ai/v1/systemone'

const ROLE_WEIGHT: Record<Role, number> = {
  surface: 1,
  text: 0.9,
  accent: 0.85,
  control: 0.85,
  media: 0.5,
  chrome: 0.45,
}

const KIND_BONUS: Record<LabKind, number> = {
  prop: 0.14,
  knob: 0.12,
  copy: 0.1,
  layout: 0.1,
  style: 0.05,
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

interface CandidateCluster {
  id: string
  kind: LabKind
  label: string
  owner: string
  role: Role
  axis?: StyleAxis
  axes: StyleAxis[]
  members: string[]
  copyMembers: string[]
  sources: string[]
  sample: string
  nodes: LabNode[]
  patchTargets: LabPatchTarget[]
  baseScore: number
  area: number
  repeat: number
  instances: number
  visible: boolean
  why: string
  jevProbability?: number | null
  rejected?: 'below-min-score' | 'hidden'
}

function componentName(owner: string): string {
  const parts = owner.split('.').filter((part) => part !== 'module' && part !== 'anonymous')
  return parts[parts.length - 1] ?? owner
}

function slug(label: string, used: Set<string>): string {
  const base = `lab:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)}`
  let id = base || 'lab:control'
  let n = 2
  while (used.has(id)) {
    id = `${base}-${n}`
    n += 1
  }
  used.add(id)
  return id
}

function explainCluster(
  node: LabNode,
  instances: number,
  areaRatio: number,
): string {
  if (node.kind === 'prop') {
    const prop = node.propBindings[0]?.prop ?? 'variant'
    return `${componentName(node.owner)}.${prop} already maps variants in code (${instances}× visible)`
  }
  if (node.kind === 'knob') {
    return `Code constant ${node.knobName} directly shapes list density or timing`
  }
  if (node.kind === 'copy') {
    return node.copyAttr
      ? `User-facing ${node.copyAttr} attribute on ${node.tag}`
      : `Primary visible copy inside <${node.tag}>`
  }
  if (node.kind === 'layout') {
    return `Controls spatial structure (${node.layoutKind})`
  }
  const pct = Math.round(Math.min(1, areaRatio) * 100)
  const parts: string[] = []
  if (instances > 1) parts.push(`repeated ${instances}×`)
  if (pct >= 4) parts.push(`${pct}% canvas area`)
  if (parts.length === 0) parts.push('editable Tailwind surface')
  return `${parts.join(' · ')} in ${componentName(node.owner)}`
}

function clusterCandidates(
  inventory: LabInventory,
  measures: LabMeasure[],
): CandidateCluster[] {
  const byNodeId = new Map(measures.map((measure) => [measure.nodeId, measure]))
  const buckets = new Map<string, CandidateCluster>()
  const used = new Set<string>()
  const allowedAxes = new Set<StyleAxis>([...DEFAULT_CONTROLLABLE_AXES, 'space.padding'])

  for (const node of inventory.nodes) {
    if (node.kind === 'style' && node.axis && !allowedAxes.has(node.axis)) continue
    const key = [
      node.kind,
      node.owner,
      node.tag,
      node.axis ?? '',
      node.knobName ?? '',
      node.copyAttr ?? '',
      node.copyText ?? '',
      node.layoutKind ?? '',
      node.classLiteral ?? '',
      node.repeat.kind,
      node.repeat.expression ?? '',
    ].join('|')

    const existing = buckets.get(key)
    const source = `${node.file}:${node.line}`
    if (existing) {
      if (node.kind === 'copy') {
        if (!existing.copyMembers.includes(node.id)) existing.copyMembers.push(node.id)
      } else if (!existing.members.includes(node.id)) {
        existing.members.push(node.id)
      }
      if (!existing.sources.includes(source)) existing.sources.push(source)
      existing.nodes.push(node)
      existing.patchTargets.push(...node.patchTargets)
      continue
    }

    const id = slug(node.label, used)
    buckets.set(key, {
      id,
      kind: node.kind,
      label: node.label,
      owner: node.owner,
      role: node.role,
      axis: node.axis,
      axes: node.axes,
      members: node.kind === 'copy' ? [] : [node.id],
      copyMembers: node.kind === 'copy' ? [node.id] : [],
      sources: [source],
      sample: node.classLiteral ?? node.summary,
      nodes: [node],
      patchTargets: [...node.patchTargets],
      baseScore: 0,
      area: 0,
      repeat: 0,
      instances: 0,
      visible: false,
      why: '',
    })
  }

  const out: CandidateCluster[] = []
  for (const cluster of buckets.values()) {
    const related = cluster.nodes
      .map((node) => byNodeId.get(node.id))
      .filter((measure): measure is LabMeasure => Boolean(measure))
    const instances = related.reduce((sum, measure) => sum + measure.instances, 0)
    const visible = cluster.kind === 'knob' ? true : related.some((measure) => measure.visible)
    if (!visible || (cluster.kind !== 'knob' && instances === 0)) {
      out.push({ ...cluster, rejected: 'hidden', instances: 0, visible: false, why: 'Not rendered in this state' })
      continue
    }
    const areaRatio = related.reduce((sum, measure) => sum + measure.areaRatio, 0)
    const area = Math.min(1, areaRatio)
    const repeat = Math.min(instances, 8) / 8
    const roleWeight = ROLE_WEIGHT[cluster.role]
    const bonus = KIND_BONUS[cluster.kind]
    const baseScore = Math.min(1, 0.38 * area + 0.22 * repeat + 0.26 * roleWeight + bonus)
    const sampleNode = cluster.nodes[0]
    const rejected = baseScore < 0.16 ? ('below-min-score' as const) : undefined
    out.push({
      ...cluster,
      instances: Math.max(1, instances),
      visible: true,
      area,
      repeat,
      baseScore,
      rejected,
      why: explainCluster(sampleNode, Math.max(1, instances), areaRatio),
    })
  }
  return out
}

function measuredDefault(cluster: CandidateCluster, measures: LabMeasure[]): string | number | boolean {
  const sample = cluster.nodes[0]
  if (cluster.kind === 'knob') return sample.knobValue ?? 1
  if (cluster.kind === 'copy') return sample.copyText ?? ''
  if (cluster.kind === 'layout') {
    const tokens = classTokens(sample.classLiteral ?? '')
    const match = cluster.nodes[0].layoutOptions?.find((opt) => tokens.includes(opt.value))
    return match?.value ?? cluster.nodes[0].layoutOptions?.[0]?.value ?? ''
  }
  if (cluster.kind === 'prop') {
    const binding = sample.propBindings[0]
    const patch = cluster.patchTargets.find((target) => target.kind === 'prop-value')
    if (patch && patch.kind === 'prop-value') return patch.currentValue
    const preferred =
      binding?.values.find((value) => value === 'default' || value === 'primary') ??
      binding?.values[0]
    return preferred ?? ''
  }
  if (cluster.axis) {
    for (const measure of measures) {
      if (!cluster.members.includes(measure.nodeId)) continue
      const raw = measure.computed[cluster.axis]
      if (!raw) continue
      const normalized = normalizeComputed(cluster.axis, raw)
      if (normalized !== null) return normalized
    }
    if (cluster.axis.startsWith('color.')) {
      return resolveColorDefault(sample.classLiteral ?? '', cluster.axis)
    }
    return defaultFor(cluster.axis, sample.classLiteral ?? '')
  }
  return ''
}

function toControl(
  cluster: CandidateCluster,
  measures: LabMeasure[],
  score: number,
  jevProbability: number | null,
): LabControl {
  const sample = cluster.nodes[0]
  const fallback = measuredDefault(cluster, measures)
  const base = {
    id: cluster.id,
    kind: cluster.kind,
    label: cluster.label,
    owner: cluster.owner,
    why: cluster.why,
    score,
    jevProbability,
    axis: cluster.axis,
    axes: cluster.axes,
    members: cluster.members,
    copyMembers: cluster.copyMembers,
    instances: cluster.instances,
    sources: cluster.sources,
    patchTargets: cluster.patchTargets,
  }

  if (cluster.kind === 'copy') {
    return {
      ...base,
      widget: 'text',
      args: { maxLength: 120 },
      default: String(fallback),
      binding: { commit: 'copy-text' },
    }
  }

  if (cluster.kind === 'knob') {
    return {
      ...base,
      widget: 'number',
      args: {
        min: sample.knobMin ?? 1,
        max: sample.knobMax ?? 24,
        step: sample.knobStep ?? 1,
        unit: /DEBOUNCE|DELAY|TIMEOUT/i.test(sample.knobName ?? '') ? 'ms' : '',
      },
      default: Number(fallback),
      binding: { commit: 'constant-knob' },
    }
  }

  if (cluster.kind === 'layout') {
    return {
      ...base,
      widget: 'segmented',
      args: { options: sample.layoutOptions ?? [] },
      default: String(fallback),
      binding: { commit: 'layout-class' },
    }
  }

  if (cluster.kind === 'prop') {
    const binding = sample.propBindings[0]
    const options = (binding?.values ?? []).map((value) => ({ value, label: value }))
    return {
      ...base,
      widget: 'segmented',
      args: { options },
      default: String(fallback),
      binding: {
        commit: 'existing-prop',
        component: componentName(cluster.owner),
        prop: binding?.prop,
        valueMap: binding?.map,
      },
    }
  }

  const axis = cluster.axis ?? 'color.bg'
  if (axis === 'type.weight') {
    const options = [400, 500, 600, 700].map((value) => ({ value: String(value), label: String(value) }))
    return {
      ...base,
      widget: 'segmented',
      args: { options },
      default: Number(fallback) || 400,
      binding: { commit: sample.intrinsic ? 'element-class' : 'new-prop' },
    }
  }
  if (axis.startsWith('color.')) {
    const color = String(fallback)
    return {
      ...base,
      widget: 'color',
      args: { fallback: color },
      default: color,
      binding: { commit: sample.intrinsic ? 'element-class' : 'new-prop' },
    }
  }
  const current = typeof fallback === 'number' ? fallback : defaultFor(axis, sample.classLiteral ?? '')
  const numeric = typeof current === 'number' ? current : 16
  return {
    ...base,
    widget: 'slider',
    args: sliderArgs(axis, numeric),
    default: numeric,
    binding: { commit: sample.intrinsic ? 'element-class' : 'new-prop' },
  }
}

interface CachedInterpretation {
  fingerprint: string
  model: string
  probabilities: Record<string, number>
}

async function queryJevProbabilities(params: {
  rootDir: string
  frame: string
  state: string
  fingerprint: string
  candidates: CandidateCluster[]
  useCache: boolean
  timeoutMs?: number
}): Promise<{ probabilities: Record<string, number>; cached: boolean; usedJev: boolean }> {
  const cacheDir = path.join(params.rootDir, '.atelier/labs/.cache')
  const cachePath = path.join(cacheDir, `${params.frame}.${params.state}.${params.fingerprint}.json`)
  if (params.useCache && existsSync(cachePath)) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, 'utf8')) as CachedInterpretation
      if (cached.fingerprint === params.fingerprint && cached.probabilities) {
        return { probabilities: cached.probabilities, cached: true, usedJev: true }
      }
    } catch {
      // Ignore corrupt cache and re-evaluate cleanly.
    }
  }

  loadEnvConfig(params.rootDir)
  const apiKey = process.env.TYPESAFE_API_KEY ?? process.env.JEV_API
  if (!apiKey || params.candidates.length === 0) {
    return { probabilities: {}, cached: false, usedJev: false }
  }

  const subset = params.candidates.slice(0, 12)
  const questions = Object.fromEntries(
    subset.map((candidate, index) => [
      `c_${index}`,
      {
        type: 'noul' as const,
        instructions: `In Lab Mode for React component "${params.frame}" (${params.state}), would a developer want "${candidate.label}" (${candidate.kind}: ${candidate.sample}) as a primary live-editable control?`,
      },
    ]),
  )

  try {
    const response = await fetch(TYPESAFE_SYSTEM_ONE_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(params.timeoutMs ?? 4500),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: DEFAULT_JEV_MODEL,
        state: {
          frame: params.frame,
          state: params.state,
          candidates: subset.map((candidate) => ({
            id: candidate.id,
            kind: candidate.kind,
            label: candidate.label,
            owner: componentName(candidate.owner),
            areaPct: Math.round(candidate.area * 100),
            instances: candidate.instances,
            sample: candidate.sample,
          })),
        },
        questions,
      }),
    })
    if (!response.ok) {
      return { probabilities: {}, cached: false, usedJev: false }
    }
    const parsed = z
      .object({
        answers: z.record(z.string(), z.object({ noul: z.number().finite().min(0).max(1) })).optional(),
      })
      .parse(await response.json())
    if (!parsed.answers) {
      return { probabilities: {}, cached: false, usedJev: false }
    }
    const probabilities: Record<string, number> = {}
    subset.forEach((candidate, index) => {
      const value = parsed.answers?.[ `c_${index}` ]?.noul
      if (typeof value === 'number') probabilities[candidate.id] = value
    })
    if (params.useCache && Object.keys(probabilities).length > 0) {
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(
        cachePath,
        `${JSON.stringify({ fingerprint: params.fingerprint, model: DEFAULT_JEV_MODEL, probabilities }, null, 2)}\n`,
      )
    }
    return { probabilities, cached: false, usedJev: Object.keys(probabilities).length > 0 }
  } catch {
    return { probabilities: {}, cached: false, usedJev: false }
  }
}

function diversifyControls(clusters: CandidateCluster[], maxControls: number): CandidateCluster[] {
  const sorted = [...clusters].sort((a, b) => {
    if (b.baseScore !== a.baseScore) return b.baseScore - a.baseScore
    const axisA = a.axis ? AXIS_PREFERENCE.indexOf(a.axis) : 0
    const axisB = b.axis ? AXIS_PREFERENCE.indexOf(b.axis) : 0
    return axisA - axisB
  })

  // Phase 1: pick the strongest representative per (owner, kind) so Lab Mode surfaces
  // diverse mind-reader hypotheses across copy, props, knobs, layout, and style.
  const picked: CandidateCluster[] = []
  const seenBucket = new Set<string>()
  for (const cluster of sorted) {
    const key = `${cluster.owner}|${cluster.kind}`
    if (seenBucket.has(key)) continue
    seenBucket.add(key)
    picked.push(cluster)
    if (picked.length >= maxControls) return picked
  }

  // Phase 2: fill remaining slots with next highest-leverage controls.
  const pickedIds = new Set(picked.map((cluster) => cluster.id))
  for (const cluster of sorted) {
    if (pickedIds.has(cluster.id)) continue
    picked.push(cluster)
    if (picked.length >= maxControls) break
  }
  return picked
}

function buildPresets(controls: LabControl[]): LabPreset[] {
  const presets: LabPreset[] = []

  const compact: Record<string, string | number | boolean> = {}
  const airy: Record<string, string | number | boolean> = {}
  const highContrast: Record<string, string | number | boolean> = {}

  for (const control of controls) {
    if (control.kind === 'style' && control.axis === 'space.gap' && typeof control.default === 'number') {
      compact[control.id] = Math.max(4, Math.round(control.default * 0.5))
      airy[control.id] = Math.min(32, Math.round(control.default * 1.5) + 4)
    }
    if (control.kind === 'style' && control.axis === 'space.padding' && typeof control.default === 'number') {
      compact[control.id] = Math.max(8, Math.round(control.default * 0.7))
      airy[control.id] = Math.min(36, Math.round(control.default * 1.4))
    }
    if (control.kind === 'style' && control.axis === 'radius' && typeof control.default === 'number') {
      compact[control.id] = Math.max(4, Math.min(8, control.default))
      airy[control.id] = Math.max(16, control.default + 4)
    }
    if (control.kind === 'style' && control.axis === 'color.bg') {
      highContrast[control.id] = '#0f172a'
    }
    if (control.kind === 'style' && control.axis === 'color.text') {
      highContrast[control.id] = '#f8fafc'
    }
    if (control.kind === 'style' && control.axis === 'color.border') {
      highContrast[control.id] = '#334155'
    }
    if (control.kind === 'knob' && typeof control.default === 'number') {
      compact[control.id] = Math.max(1, control.default + 2)
    }
  }

  if (Object.keys(compact).length > 0) {
    presets.push({
      id: 'preset:compact',
      name: 'Tighten density',
      description: 'Tighter spacing & sharper corners for higher information density',
      values: compact,
    })
  }
  if (Object.keys(airy).length > 0) {
    presets.push({
      id: 'preset:airy',
      name: 'Airy editorial',
      description: 'Generous breathing room & softer card radius',
      values: airy,
    })
  }
  if (Object.keys(highContrast).length >= 2) {
    presets.push({
      id: 'preset:slate-dark',
      name: 'Slate contrast',
      description: 'Deep slate surface & crisp light foreground tokens',
      values: highContrast,
    })
  }
  return presets
}

export async function interpretLabSession(args: {
  rootDir: string
  inventory: LabInventory
  measures: LabMeasure[]
  state: string
  variants: Record<string, string>
  maxControls?: number
  skipAi?: boolean
  useCache?: boolean
}): Promise<LabSession> {
  const maxControls = args.maxControls ?? 10
  const clusters = clusterCandidates(args.inventory, args.measures)
  const active = clusters.filter((cluster) => !cluster.rejected)
  const sortedActive = [...active].sort((a, b) => b.baseScore - a.baseScore)

  const jev = args.skipAi
    ? { probabilities: {} as Record<string, number>, cached: false, usedJev: false }
    : await queryJevProbabilities({
        rootDir: args.rootDir,
        frame: args.inventory.frame,
        state: args.state,
        fingerprint: args.inventory.sourceFingerprint,
        candidates: sortedActive,
        useCache: args.useCache ?? true,
      })

  const scored = sortedActive.map((cluster) => {
    const prob = jev.probabilities[cluster.id]
    if (typeof prob === 'number') {
      const combined = Math.min(1, 0.45 * prob + 0.55 * cluster.baseScore)
      return { ...cluster, baseScore: combined, jevProbability: prob }
    }
    return { ...cluster, jevProbability: null as number | null }
  })

  const chosen = diversifyControls(scored, maxControls)
  const controls = chosen.map((cluster) =>
    toControl(cluster, args.measures, cluster.baseScore, cluster.jevProbability ?? null),
  )

  const rejectedHidden = clusters.filter((cluster) => cluster.rejected === 'hidden')
  const rejectedLow = clusters.filter((cluster) => cluster.rejected === 'below-min-score')
  const rejected = [
    ...rejectedLow.slice(0, 6).map((cluster) => ({
      id: cluster.id,
      label: cluster.label,
      reason: 'Low visual/semantic leverage on this state',
    })),
    ...(rejectedHidden.length > 0
      ? [
          {
            id: 'hidden',
            label: `${rejectedHidden.length} controls hidden in "${args.state}"`,
            reason: 'Not mounted in this state',
          },
        ]
      : []),
  ]

  return {
    schemaVersion: 1,
    frame: args.inventory.frame,
    state: args.state,
    variants: args.variants,
    sourceFingerprint: args.inventory.sourceFingerprint,
    interpreter: jev.usedJev ? 'jev' : 'heuristic',
    cached: jev.cached,
    controls,
    presets: buildPresets(controls),
    rejected,
  }
}
