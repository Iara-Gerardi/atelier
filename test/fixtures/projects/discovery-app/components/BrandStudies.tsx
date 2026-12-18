const ACCENTS = { teal: { hex: '#0aa' }, rose: { hex: '#f0a' } } as const
const ARCHIVED_ACCENTS = { koi: { hex: '#f80' } } as const
export function BrandStudies({ initial = 'koi' as keyof typeof ACCENTS }: { initial?: keyof typeof ACCENTS }) {
  return <div style={{ color: ACCENTS[initial].hex }}>{initial}{ARCHIVED_ACCENTS.koi.hex}</div>
}
