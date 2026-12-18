import { useTheme } from '@/lib/theme'
export function LocaleCard({ locale, columns }: { locale: 'en' | 'es'; columns: 1 | 2 | 3 }) {
  const theme = useTheme()
  return <div data-theme={theme} style={{ columnCount: columns }}>{locale === 'es' ? 'Hola' : 'Hello'}</div>
}
