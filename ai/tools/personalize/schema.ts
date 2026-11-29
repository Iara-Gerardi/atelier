import type { StyleAxis } from './tailwind'

export type { StyleAxis }

export type Role = 'surface' | 'text' | 'accent' | 'control' | 'media' | 'chrome'

export interface Repeat {
  kind: 'once' | 'map'
  expression?: string
}

export interface PropBinding {
  prop: string
  kind: 'enum-map'
  values: string[]
  map: Record<string, string>
  covers: StyleAxis[]
}

export interface StyleNode {
  id: string
  file: string
  line: number
  owner: string
  tag: string
  intrinsic: boolean
  classLiteral: string | null
  classExpr: string | null
  axes: StyleAxis[]
  layout: string[]
  propBindings: PropBinding[]
  repeat: Repeat
}

export interface Binding {
  preview: 'element'
  commit: 'element-class' | 'existing-prop' | 'new-prop'
  passDown: boolean
  component?: string
  prop?: string
  valueMap?: Record<string, string>
  reason: string
}

export interface Measure {
  nodeId: string
  instances: number
  areaRatio: number
  visible: boolean
  computed: Partial<Record<StyleAxis, string>>
}

export interface Impact {
  score: number
  area: number
  repeat: number
  role: number
}

export interface Group {
  id: string
  label: string
  owner: string
  axis: StyleAxis
  axes: StyleAxis[]
  role: Role
  members: string[]
  sources: string[]
  sample: string
  binding: Binding
  impact: Impact
  rejected?: 'layout' | 'below-min-score' | 'hidden'
}

export interface ColorArgs {
  fallback: string
}

export interface SliderArgs {
  min: number
  max: number
  step: number
  unit: 'px' | 'rem'
}

export interface SegmentedArgs {
  options: Array<{ value: string; label: string }>
}

export interface ControlSpec {
  id: string
  groupId: string
  widget: 'color' | 'slider' | 'segmented'
  label: string
  args: ColorArgs | SliderArgs | SegmentedArgs
  default: string | number
  axis: StyleAxis
  axes: StyleAxis[]
  members: string[]
  instances: number
  score: number
  binding: Binding
  sources: string[]
  sample: string
}

export interface StyleInventory {
  schemaVersion: 1
  frame: string
  sourceFingerprint: string
  nodes: StyleNode[]
}

export interface PersonalizeSession {
  schemaVersion: 1
  frame: string
  state: string
  variants: Record<string, string>
  sourceFingerprint: string
  controls: ControlSpec[]
  rejected: Array<{ id: string; label: string; reason: string }>
}

export type PersonalizeValues = Record<string, string | number>

export interface PlanOptions {
  axes?: StyleAxis[]
  maxControls?: number
  minScore?: number
}
