import {
  AXIS_CSS,
  AXIS_LABEL,
  DEFAULT_CONTROLLABLE_AXES,
  STYLE_AXES,
  axisOfToken,
  classTokens,
  cssValue,
  declarationsFromClasses,
  defaultFor,
  isFullRadius,
  isLayoutToken,
  layoutTokens,
  normalizeComputed,
  parseAxes,
  sliderArgs,
  type StyleAxis,
} from '../personalize/tailwind'

export {
  AXIS_CSS,
  AXIS_LABEL,
  DEFAULT_CONTROLLABLE_AXES,
  STYLE_AXES,
  axisOfToken,
  classTokens,
  cssValue,
  declarationsFromClasses,
  defaultFor,
  isFullRadius,
  isLayoutToken,
  layoutTokens,
  normalizeComputed,
  parseAxes,
  sliderArgs,
  type StyleAxis,
}

/**
 * Extended Tailwind v4 palette for accurate color inspection and reverse
 * mapping from edited hex values back to idiomatic Tailwind utility tokens.
 */
export const TAILWIND_HEX: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  'slate-50': '#f8fafc',
  'slate-100': '#f1f5f9',
  'slate-200': '#e2e8f0',
  'slate-300': '#cbd5e1',
  'slate-500': '#64748b',
  'slate-700': '#334155',
  'slate-900': '#0f172a',
  'gray-50': '#f9fafb',
  'gray-100': '#f3f4f6',
  'gray-200': '#e5e7eb',
  'gray-300': '#d1d5db',
  'gray-400': '#9ca3af',
  'gray-500': '#6b7280',
  'gray-600': '#4b5563',
  'gray-700': '#374151',
  'gray-800': '#1f2937',
  'gray-900': '#111827',
  'zinc-50': '#fafafa',
  'zinc-100': '#f4f4f5',
  'zinc-200': '#e4e4e7',
  'zinc-700': '#3f3f46',
  'zinc-900': '#18181b',
  'red-50': '#fef2f2',
  'red-200': '#fecaca',
  'red-500': '#ef4444',
  'red-600': '#dc2626',
  'red-700': '#b91c1c',
  'orange-50': '#fff7ed',
  'orange-500': '#f97316',
  'orange-700': '#c2410c',
  'amber-50': '#fffbeb',
  'amber-200': '#fde68a',
  'amber-500': '#f59e0b',
  'amber-700': '#b45309',
  'amber-800': '#92400e',
  'green-50': '#f0fdf4',
  'green-100': '#dcfce7',
  'green-200': '#bbf7d0',
  'green-600': '#16a34a',
  'green-700': '#15803d',
  'green-800': '#166534',
  'emerald-50': '#ecfdf5',
  'emerald-200': '#a7f3d0',
  'emerald-600': '#059669',
  'emerald-800': '#065f46',
  'sky-50': '#f0f9ff',
  'sky-600': '#0284c7',
  'blue-50': '#eff6ff',
  'blue-200': '#bfdbfe',
  'blue-600': '#2563eb',
  'blue-700': '#1d4ed8',
  'indigo-50': '#eef2ff',
  'indigo-100': '#e0e7ff',
  'indigo-200': '#c7d2fe',
  'indigo-500': '#6366f1',
  'indigo-600': '#4f46e5',
  'indigo-700': '#4338ca',
  'violet-50': '#f5f3ff',
  'violet-600': '#7c3aed',
  'rose-50': '#fff1f2',
  'rose-200': '#fecdd3',
  'rose-600': '#e11d48',
  'rose-800': '#9f1239',
}

const HEX_TO_TOKEN = new Map<string, string>(
  Object.entries(TAILWIND_HEX).map(([token, hex]) => [hex.toLowerCase(), token]),
)

const PX_TO_TEXT: Record<number, string> = {
  12: 'text-xs',
  14: 'text-sm',
  16: 'text-base',
  18: 'text-lg',
  20: 'text-xl',
  24: 'text-2xl',
  30: 'text-3xl',
  36: 'text-4xl',
}

const WEIGHT_TO_CLASS: Record<number, string> = {
  100: 'font-thin',
  200: 'font-extralight',
  300: 'font-light',
  400: 'font-normal',
  500: 'font-medium',
  600: 'font-semibold',
  700: 'font-bold',
  800: 'font-extrabold',
  900: 'font-black',
}

const PX_TO_RADIUS: Record<number, string> = {
  0: 'rounded-none',
  2: 'rounded-sm',
  4: 'rounded',
  6: 'rounded-md',
  8: 'rounded-lg',
  12: 'rounded-xl',
  16: 'rounded-2xl',
  24: 'rounded-3xl',
}

const PX_TO_SPACE: Record<number, string> = {
  0: '0',
  1: 'px',
  2: '0.5',
  4: '1',
  6: '1.5',
  8: '2',
  10: '2.5',
  12: '3',
  14: '3.5',
  16: '4',
  20: '5',
  24: '6',
  32: '8',
  40: '10',
  48: '12',
}

export function resolveColorDefault(className: string, axis: StyleAxis): string {
  const prefix = axis === 'color.bg' ? 'bg-' : axis === 'color.border' ? 'border-' : 'text-'
  for (const token of classTokens(className)) {
    if (axisOfToken(token) !== axis) continue
    const key = token.slice(prefix.length)
    if (TAILWIND_HEX[key]) return TAILWIND_HEX[key]
  }
  return defaultFor(axis, className) as string
}

/**
 * Convert an edited Lab control value back into an idiomatic Tailwind class
 * token (falling back to Tailwind arbitrary bracket syntax for custom values).
 */
export function tailwindTokenForValue(
  axis: StyleAxis,
  value: string | number,
  existingToken?: string,
): string {
  if (axis === 'color.bg' || axis === 'color.text' || axis === 'color.border') {
    const prefix = axis === 'color.bg' ? 'bg-' : axis === 'color.border' ? 'border-' : 'text-'
    const hex = String(value).trim().toLowerCase()
    const named = HEX_TO_TOKEN.get(hex)
    return named ? `${prefix}${named}` : `${prefix}[${hex}]`
  }
  const num = Number(value)
  if (axis === 'type.size') {
    return PX_TO_TEXT[num] ?? `text-[${num}px]`
  }
  if (axis === 'type.weight') {
    return WEIGHT_TO_CLASS[num] ?? `font-[${num}]`
  }
  if (axis === 'radius') {
    return PX_TO_RADIUS[num] ?? `rounded-[${num}px]`
  }
  if (axis === 'space.gap') {
    const prefix = existingToken?.startsWith('gap-x-')
      ? 'gap-x-'
      : existingToken?.startsWith('gap-y-')
        ? 'gap-y-'
        : 'gap-'
    const scale = PX_TO_SPACE[num]
    return scale ? `${prefix}${scale}` : `${prefix}[${num}px]`
  }
  if (axis === 'space.padding') {
    const match = existingToken?.match(/^(p[xytrbl]?)-/)
    const prefix = match ? `${match[1]}-` : 'p-'
    const scale = PX_TO_SPACE[num]
    return scale ? `${prefix}${scale}` : `${prefix}[${num}px]`
  }
  if (axis === 'space.margin') {
    const match = existingToken?.match(/^(m[xytrbl]?)-/)
    const prefix = match ? `${match[1]}-` : 'm-'
    const scale = PX_TO_SPACE[num]
    return scale ? `${prefix}${scale}` : `${prefix}[${num}px]`
  }
  if (axis === 'type.leading') {
    return `leading-[${num}px]`
  }
  return existingToken ?? ''
}

export function replaceAxisClassToken(
  classLiteral: string,
  axis: StyleAxis,
  value: string | number,
): string {
  const tokens = classLiteral.split(/\s+/).filter(Boolean)
  const index = tokens.findIndex((token) => !token.includes(':') && axisOfToken(token) === axis)
  if (index === -1) {
    const nextToken = tailwindTokenForValue(axis, value)
    return nextToken ? [...tokens, nextToken].join(' ') : classLiteral
  }
  const replacement = tailwindTokenForValue(axis, value, tokens[index])
  if (!replacement) return classLiteral
  const next = [...tokens]
  next[index] = replacement
  return next.join(' ')
}
