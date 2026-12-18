import type { VariantAxis, VariantValue } from './registry/types'

export type { VariantAxis, VariantValue }

/**
 * Atelier's own fallback registry: no axes. The preview replaces this module
 * with the project's `atelier/variants.ts` (or legacy `.atelier/variants.ts`)
 * when one exists, so workbench code always reads the project's axes from
 * here. Keep the runtime exports (`variantAxes`, `defaultVariants`,
 * `describeValue`) in sync with the virtual module in `vite.atelier.config.ts`.
 *
 * Workbench code treats axes as plain strings. Projects get precise types
 * through the `Register` interface in `registry/types.ts`.
 */
export const variantAxes: Record<string, VariantAxis> = {}

export type VariantKey = string
export type VariantValues = Record<string, string>
export type PartialVariants = Partial<VariantValues>

export const defaultVariants: VariantValues = Object.fromEntries(
  Object.entries(variantAxes).map(([key, axis]) => [key, axis.default]),
)

/** Rich metadata of one value of an axis, or `undefined` when unknown. */
export function describeValue(axis: string, value: string): VariantValue | undefined {
  return variantAxes[axis]?.values.find((entry) => entry.value === value)
}
