/**
 * Test double for `.atelier/variants.ts` (which is empty outside a project):
 * the example app's `auth` axis. Use with
 * `vi.mock('./variants', () => import('../test/helpers/variantsMock'))`.
 */
import { variantAxes as exampleAxes } from '../../atelier/variants'
import type { VariantAxis, VariantValue } from '../../.atelier/registry/types'

export const variantAxes: Record<string, VariantAxis> = exampleAxes
export const defaultVariants: Record<string, string> = Object.fromEntries(Object.entries(variantAxes).map(([key, axis]) => [key, axis.default]))
export function describeValue(axis: string, value: string): VariantValue | undefined {
  return variantAxes[axis]?.values.find((entry) => entry.value === value)
}
