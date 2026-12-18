import { getTranslations } from 'next-intl/server'
export default async function LandingClosing() {
  const t = await getTranslations('closing')
  return <h2>{t('title')}</h2>
}
