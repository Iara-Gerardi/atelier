import { z } from 'zod'
import type { PropBinding, Repeat, Role } from '../personalize/schema'
import type { StyleAxis } from './palette'

export type LabKind = 'style' | 'prop' | 'copy' | 'knob' | 'layout'

export type LabWidget = 'color' | 'slider' | 'segmented' | 'text' | 'number' | 'toggle'

export interface SourceSpan {
  file: string
  line: number
  start: number
  end: number
}

export type LabPatchTarget =
  | {
      kind: 'class-axis'
      file: string
      line: number
      attrStart: number
      attrEnd: number
      attrKind: 'string' | 'template'
      axis: StyleAxis
      currentClassLiteral: string
    }
  | {
      kind: 'copy-text'
      file: string
      line: number
      start: number
      end: number
      copyMode: 'jsx-text' | 'attr-string'
      attrName?: string
      currentText: string
    }
  | {
      kind: 'prop-value'
      file: string
      line: number
      start: number
      end: number
      component: string
      prop: string
      propMode: 'default-param' | 'jsx-attr'
      currentValue: string
    }
  | {
      kind: 'constant-knob'
      file: string
      line: number
      start: number
      end: number
      name: string
      valueType: 'number' | 'boolean'
      currentValue: number | boolean
    }
  | {
      kind: 'layout-class'
      file: string
      line: number
      attrStart: number
      attrEnd: number
      attrKind: 'string' | 'template'
      layoutKind: 'grid-cols' | 'max-width'
      currentClassLiteral: string
    }

export interface LabNode {
  id: string
  kind: LabKind
  file: string
  line: number
  owner: string
  tag: string
  intrinsic: boolean
  label: string
  summary: string
  role: Role
  repeat: Repeat
  axis?: StyleAxis
  axes: StyleAxis[]
  classLiteral: string | null
  propBindings: PropBinding[]
  copyText?: string
  copyAttr?: string
  knobName?: string
  knobValue?: number | boolean
  knobMin?: number
  knobMax?: number
  knobStep?: number
  layoutKind?: 'grid-cols' | 'max-width'
  layoutOptions?: Array<{ value: string; label: string }>
  patchTargets: LabPatchTarget[]
}

export interface LabInventory {
  schemaVersion: 1
  frame: string
  sourceFingerprint: string
  files: string[]
  nodes: LabNode[]
}

export interface LabMeasure {
  nodeId: string
  instances: number
  areaRatio: number
  visible: boolean
  computed: Partial<Record<StyleAxis, string>>
}

export interface LabControl {
  id: string
  kind: LabKind
  widget: LabWidget
  label: string
  owner: string
  why: string
  score: number
  jevProbability: number | null
  axis?: StyleAxis
  axes: StyleAxis[]
  args:
    | { fallback: string }
    | { min: number; max: number; step: number; unit: string }
    | { options: Array<{ value: string; label: string }> }
    | { maxLength: number; multiline?: boolean }
    | { trueLabel: string; falseLabel: string }
  default: string | number | boolean
  members: string[]
  copyMembers: string[]
  instances: number
  sources: string[]
  binding?: {
    commit: 'existing-prop' | 'element-class' | 'copy-text' | 'constant-knob' | 'layout-class' | 'new-prop'
    component?: string
    prop?: string
    valueMap?: Record<string, string>
  }
  patchTargets: LabPatchTarget[]
}

export interface LabPreset {
  id: string
  name: string
  description: string
  values: Record<string, string | number | boolean>
}

export interface LabSession {
  schemaVersion: 1
  frame: string
  state: string
  variants: Record<string, string>
  sourceFingerprint: string
  interpreter: 'jev' | 'ai' | 'heuristic'
  cached: boolean
  controls: LabControl[]
  presets: LabPreset[]
  rejected: Array<{ id: string; label: string; reason: string }>
}

export type LabValues = Record<string, string | number | boolean>

export const labExperimentSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1),
  name: z.string().min(1),
  frame: z.string().min(1),
  state: z.string().min(1),
  variants: z.record(z.string(), z.string()).default({}),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  sourceFingerprint: z.string().min(1),
  status: z.enum(['throwaway', 'committed']).default('throwaway'),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  snapshotId: z.string().optional(),
})

export type LabExperiment = z.infer<typeof labExperimentSchema>

export interface LabDiffHunk {
  file: string
  before: string
  after: string
  descriptions: string[]
}

export interface LabDiffResult {
  frame: string
  changes: number
  files: LabDiffHunk[]
}

export interface LabCommitResult {
  frame: string
  appliedCount: number
  filesChanged: string[]
  snapshotId: string
  diffs: LabDiffHunk[]
}

export interface LabDismantleResult {
  removedExperiments: number
  removedFiles: string[]
  restoredFiles: string[]
  clearedCacheFiles: number
}
