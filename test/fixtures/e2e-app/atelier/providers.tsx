import { createContext, useContext, type ReactNode } from 'react'

/** `locale` applies to every frame, without each frame opting in. */
export const variants = ['locale'] as const

const LocaleContext = createContext('en')
export const useLocale = () => useContext(LocaleContext)

export default function Providers({ frame, variants, children }: { frame: string; state: string; variants: Record<string, string>; children: ReactNode }) {
  return (
    <LocaleContext.Provider value={variants.locale ?? 'en'}>
      <div data-provider-frame={frame}>{children}</div>
    </LocaleContext.Provider>
  )
}
