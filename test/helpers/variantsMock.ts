/**
 * Test double for `.atelier/variants.ts` (which has no axes outside a project):
 * one `auth` axis. Use with
 * `vi.mock('./variants', () => import('../test/helpers/variantsMock'))`.
 */
import type { VariantAxis, VariantValue } from '../../.atelier/registry/types'

const value = (name: string): VariantValue => ({ value: name, label: name, description: name })

export const variantAxes: Record<string, VariantAxis> = {
  auth: {
    label: 'Auth',
    description: 'User role',
    default: 'guest',
    values: ['guest', 'student', 'professor', 'admin'].map(value),
  },
}
export const defaultVariants: Record<string, string> = Object.fromEntries(Object.entries(variantAxes).map(([key, axis]) => [key, axis.default]))
export function describeValue(axis: string, name: string): VariantValue | undefined {
  return variantAxes[axis]?.values.find((entry) => entry.value === name)
}
