/**
 * Atelier shim for `next-intl/server`. Its APIs read the request on the
 * server; in a frame they throw a typed `server-only` error that names the
 * API, so the outcome badge explains the failure instead of a request storm.
 * `setRequestLocale` is a recorded no-op. Frame the client component and give
 * it messages through `atelier/providers.tsx` (NextIntlClientProvider).
 */
import { AtelierServerOnlyError } from '../runtime/errors'

const GUIDANCE = 'Frame the client component and provide messages with NextIntlClientProvider in atelier/providers.tsx.'
let requestLocale: string | undefined

export function setRequestLocale(locale: string): void {
  requestLocale = locale
}

/** Locale recorded by `setRequestLocale` in this frame document. */
export function atelierRequestLocale(): string | undefined {
  return requestLocale
}

function serverOnly(api: string) {
  return (): never => { throw new AtelierServerOnlyError(`next-intl/server ${api}()`, GUIDANCE) }
}

export const getTranslations = serverOnly('getTranslations')
export const getMessages = serverOnly('getMessages')
export const getLocale = serverOnly('getLocale')
export const getNow = serverOnly('getNow')
export const getTimeZone = serverOnly('getTimeZone')
export const getFormatter = serverOnly('getFormatter')
export const getRequestConfig = <T,>(factory: T): T => factory
export const unstable_setRequestLocale = setRequestLocale
