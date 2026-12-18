// The fixture does not install next-intl; these are the two server APIs it imports.
declare module 'next-intl/server' {
  export function getTranslations(namespace: string): Promise<(key: string) => string>
  export function setRequestLocale(locale: string): void
}
