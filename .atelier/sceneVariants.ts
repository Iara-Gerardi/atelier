import type { SceneDef, SceneNode } from './registry/types'
import { defaultVariants, variantAxes, type VariantKey, type VariantValues } from './variants'

const AXIS_ORDER = Object.keys(variantAxes) as VariantKey[]

function inAxisOrder(keys: Iterable<VariantKey>): VariantKey[] {
  const set = new Set(keys)
  return AXIS_ORDER.filter((key) => set.has(key))
}

/**
 * Axes a gate reads. Gates are plain functions, so we run them against a
 * recording proxy: once with the defaults and once per single-axis change
 * from the defaults. That covers short-circuited reads such as
 * `variants.auth === 'admin' && variants.locale === 'es'`, where `locale` is
 * only read when `auth` is `admin`.
 */
export function gateVariantKeys(gate: NonNullable<SceneNode['gate']>): VariantKey[] {
  const read = new Set<VariantKey>()
  const probes: VariantValues[] = [defaultVariants]
  for (const axis of AXIS_ORDER) {
    for (const { value } of variantAxes[axis].values) {
      if (value !== defaultVariants[axis]) probes.push({ ...defaultVariants, [axis]: value })
    }
  }
  for (const probe of probes) {
    const recorder = new Proxy(probe, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key in variantAxes) read.add(key as VariantKey)
        return Reflect.get(target, key, receiver)
      },
    })
    try {
      gate({ variants: recorder } as Parameters<typeof gate>[0])
    } catch {
      // A throwing gate is treated as failing at runtime; the reads so far still count.
    }
  }
  return inAxisOrder(read)
}

/**
 * Variant axes a scene depends on: every axis declared by a frame the scene
 * renders, read by a node gate, or flipped by an outcome's `set`. The
 * VariantBar shows exactly these, so a gate is always controllable even when
 * no frame opts into its axis.
 */
export function sceneVariantKeys(
  scene: SceneDef,
  frameVariants: (frameName: string) => readonly VariantKey[] | undefined,
): VariantKey[] {
  const keys = new Set<VariantKey>()
  for (const node of Object.values(scene.nodes)) {
    for (const key of frameVariants(node.frame) ?? []) keys.add(key)
    if (node.gate) for (const key of gateVariantKeys(node.gate)) keys.add(key)
    for (const outcome of node.outcomes ?? []) {
      for (const key of frameVariants(outcome.frame) ?? []) keys.add(key)
      for (const key of Object.keys(outcome.set ?? {})) {
        if (key in variantAxes) keys.add(key as VariantKey)
      }
    }
  }
  return inAxisOrder(keys)
}
