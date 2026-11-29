export const STYLE_AXES = [
  'color.bg',
  'color.text',
  'color.border',
  'space.padding',
  'space.gap',
  'space.margin',
  'type.size',
  'type.weight',
  'type.leading',
  'radius',
  'shadow',
] as const

export type StyleAxis = (typeof STYLE_AXES)[number]

export const DEFAULT_CONTROLLABLE_AXES: StyleAxis[] = [
  'color.bg',
  'color.text',
  'color.border',
  'radius',
  'type.size',
  'type.weight',
  'space.gap',
]

export const AXIS_LABEL: Record<StyleAxis, string> = {
  'color.bg': 'background',
  'color.text': 'text',
  'color.border': 'border',
  'space.padding': 'padding',
  'space.gap': 'gap',
  'space.margin': 'margin',
  'type.size': 'size',
  'type.weight': 'weight',
  'type.leading': 'line height',
  radius: 'radius',
  shadow: 'shadow',
}

export const AXIS_CSS: Record<StyleAxis, string> = {
  'color.bg': 'background-color',
  'color.text': 'color',
  'color.border': 'border-color',
  'space.padding': 'padding',
  'space.gap': 'gap',
  'space.margin': 'margin',
  'type.size': 'font-size',
  'type.weight': 'font-weight',
  'type.leading': 'line-height',
  radius: 'border-radius',
  shadow: 'box-shadow',
}

const TEXT_SIZES = new Set(['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl'])
const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
}
const TEXT_PX: Record<string, number> = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  '2xl': 24,
  '3xl': 30,
  '4xl': 36,
  '5xl': 48,
  '6xl': 60,
}
const RADIUS_PX: Record<string, number> = {
  none: 0,
  sm: 2,
  '': 4,
  md: 6,
  lg: 8,
  xl: 12,
  '2xl': 16,
  '3xl': 24,
  full: 9999,
}
const SPACE_PX: Record<string, number> = {
  0: 0,
  px: 1,
  '0.5': 2,
  1: 4,
  '1.5': 6,
  2: 8,
  '2.5': 10,
  3: 12,
  '3.5': 14,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
}

const COLOR_NAMES =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const COLOR_RE = new RegExp(`^(?:white|black|transparent|(?:${COLOR_NAMES})(?:-\\d{2,3})?)$`)

const HEX: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  transparent: '#ffffff',
  'gray-900': '#111827',
  'gray-800': '#1f2937',
  'gray-700': '#374151',
  'gray-600': '#4b5563',
  'gray-500': '#6b7280',
  'gray-400': '#9ca3af',
  'gray-300': '#d1d5db',
  'gray-200': '#e5e7eb',
  'gray-100': '#f3f4f6',
  'gray-50': '#f9fafb',
  'red-700': '#b91c1c',
  'red-500': '#ef4444',
  'red-200': '#fecaca',
  'red-50': '#fef2f2',
  'indigo-700': '#4338ca',
  'indigo-600': '#4f46e5',
  'indigo-100': '#e0e7ff',
  'indigo-50': '#eef2ff',
  'green-700': '#15803d',
  'green-50': '#f0fdf4',
  'amber-700': '#b45309',
  'amber-50': '#fffbeb',
}

const LAYOUT_EXACT = new Set([
  'flex',
  'inline-flex',
  'grid',
  'block',
  'inline',
  'inline-block',
  'hidden',
  'absolute',
  'relative',
  'fixed',
  'sticky',
  'container',
  'truncate',
  'sr-only',
])

const LAYOUT_PREFIX = [
  'items-',
  'justify-',
  'content-',
  'self-',
  'place-',
  'order-',
  'col-',
  'row-',
  'w-',
  'h-',
  'min-w-',
  'max-w-',
  'min-h-',
  'max-h-',
  'overflow-',
  'z-',
  'top-',
  'left-',
  'right-',
  'bottom-',
  'inset-',
  'object-',
  'transition',
  'duration-',
  'ease-',
  'cursor-',
  'pointer-',
  'select-',
  'opacity-',
  'animate-',
  'aspect-',
  'whitespace-',
  'flex-',
  'grid-',
  'basis-',
  'grow',
  'shrink',
]

export function classTokens(className: string): string[] {
  return className
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .filter((token) => !token.includes(':') && !token.includes('[') && !token.includes(']'))
}

export function isLayoutToken(token: string): boolean {
  if (LAYOUT_EXACT.has(token)) return true
  if (/^(m|mx|my|mt|mr|mb|ml)-auto$/.test(token)) return true
  return LAYOUT_PREFIX.some((prefix) => token === prefix.replace(/-$/, '') || token.startsWith(prefix))
}

export function axisOfToken(token: string): StyleAxis | null {
  if (token.startsWith('bg-') && COLOR_RE.test(token.slice(3))) return 'color.bg'
  if (token.startsWith('text-')) {
    const rest = token.slice(5)
    if (TEXT_SIZES.has(rest)) return 'type.size'
    if (COLOR_RE.test(rest)) return 'color.text'
  }
  if (token.startsWith('border-') && COLOR_RE.test(token.slice(7))) return 'color.border'
  if (token === 'rounded' || token.startsWith('rounded-')) return 'radius'
  if (token === 'shadow' || token.startsWith('shadow-')) return 'shadow'
  if (token.startsWith('font-') && token.slice(5) in WEIGHTS) return 'type.weight'
  if (token.startsWith('leading-')) return 'type.leading'
  if (/^(?:gap|gap-x|gap-y)-/.test(token)) return 'space.gap'
  if (/^(?:p|px|py|pt|pr|pb|pl)-/.test(token)) return 'space.padding'
  if (/^(?:m|mx|my|mt|mr|mb|ml)-/.test(token) && !token.endsWith('-auto')) return 'space.margin'
  return null
}

export function parseAxes(className: string): StyleAxis[] {
  const found = new Set<StyleAxis>()
  for (const token of classTokens(className)) {
    const axis = axisOfToken(token)
    if (axis) found.add(axis)
  }
  return STYLE_AXES.filter((axis) => found.has(axis))
}

export function layoutTokens(className: string): string[] {
  return classTokens(className).filter(isLayoutToken)
}

export function colorHex(token: string): string | null {
  const body = token.replace(/^(bg|text|border)-/, '')
  return HEX[body] ?? null
}

function firstToken(className: string, axis: StyleAxis): string | null {
  for (const token of classTokens(className)) {
    if (axisOfToken(token) === axis) return token
  }
  return null
}

export function defaultFor(axis: StyleAxis, className: string): string | number {
  const token = firstToken(className, axis)
  if (axis === 'color.bg' || axis === 'color.text' || axis === 'color.border') {
    return (token && colorHex(token)) || (axis === 'color.bg' ? '#ffffff' : axis === 'color.border' ? '#e5e7eb' : '#111827')
  }
  if (axis === 'type.weight') {
    const name = token?.slice(5)
    return (name && WEIGHTS[name]) || 400
  }
  if (axis === 'type.size') {
    const name = token?.slice(5)
    return (name && TEXT_PX[name]) || 16
  }
  if (axis === 'radius') {
    if (!token || token === 'rounded') return RADIUS_PX['']
    const name = token.replace(/^rounded(?:-[trblxy]{1,2})?-/, '').replace(/^rounded-/, '')
    return RADIUS_PX[name] ?? RADIUS_PX['']
  }
  if (axis === 'space.gap' || axis === 'space.padding' || axis === 'space.margin') {
    const scale = token?.split('-').pop()
    return (scale && SPACE_PX[scale]) || 8
  }
  if (axis === 'type.leading') return 24
  return 0
}

export function cssValue(axis: StyleAxis, value: string | number): string {
  if (axis === 'color.bg' || axis === 'color.text' || axis === 'color.border' || axis === 'shadow') {
    return String(value)
  }
  if (axis === 'type.weight') return String(value)
  return `${value}px`
}

export function declarationsFromClasses(className: string, axes: StyleAxis[]): Array<[string, string]> {
  const wanted = new Set(axes)
  const out: Array<[string, string]> = []
  for (const token of classTokens(className)) {
    const axis = axisOfToken(token)
    if (!axis || !wanted.has(axis)) continue
    out.push([AXIS_CSS[axis], cssValue(axis, defaultFor(axis, token))])
  }
  return out
}

export function sliderArgs(axis: StyleAxis, current: number): { min: number; max: number; step: number; unit: 'px' } {
  if (axis === 'type.size') return { min: Math.min(10, current), max: Math.max(48, current), step: 1, unit: 'px' }
  if (axis === 'radius') return { min: 0, max: Math.max(32, current === 9999 ? 32 : current), step: 1, unit: 'px' }
  if (axis === 'space.gap' || axis === 'space.padding' || axis === 'space.margin') {
    return { min: 0, max: Math.max(48, current), step: 1, unit: 'px' }
  }
  if (axis === 'type.leading') return { min: 12, max: Math.max(64, current), step: 1, unit: 'px' }
  return { min: 0, max: Math.max(48, current), step: 1, unit: 'px' }
}

export function normalizeComputed(axis: StyleAxis, raw: string): string | number | null {
  if (axis === 'color.bg' || axis === 'color.text' || axis === 'color.border') {
    const match = raw.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/)
    if (!match) return raw.startsWith('#') ? raw : null
    const hex = [match[1], match[2], match[3]]
      .map((part) => Number(part).toString(16).padStart(2, '0'))
      .join('')
    return `#${hex}`
  }
  if (axis === 'type.weight') {
    const weight = Number.parseInt(raw, 10)
    return Number.isFinite(weight) ? weight : null
  }
  const px = Number.parseFloat(raw)
  return Number.isFinite(px) ? Math.round(px) : null
}

export function isFullRadius(className: string): boolean {
  return classTokens(className).includes('rounded-full')
}
