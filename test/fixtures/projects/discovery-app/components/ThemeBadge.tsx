import { useTheme } from '@/lib/theme'
export function ThemeBadge({ label }: { label: string }) {
  const theme = useTheme()
  return <span className={theme === 'dark' ? 'dark' : 'light'}>{label}</span>
}
