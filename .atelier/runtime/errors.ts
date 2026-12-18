/**
 * Error capture for frame documents (A5) and typed control errors thrown by
 * the Next shims. Control errors carry a `digest`, like Next's own redirect
 * and not-found errors, so classification works after serialization.
 */
import { NOT_FOUND_DIGEST, REDIRECT_DIGEST, SERVER_ONLY_DIGEST, ASYNC_COMPONENT } from './diagnose'
import { serializeError, type ErrorSource, type SerializedError } from './protocol'

export class AtelierRedirect extends Error {
  readonly digest: string
  constructor(readonly href: string) {
    super(`redirect(${JSON.stringify(href)}) was called while rendering.`)
    this.name = 'AtelierRedirect'
    this.digest = `${REDIRECT_DIGEST};${href}`
  }
}

export class AtelierNotFound extends Error {
  readonly digest = NOT_FOUND_DIGEST
  constructor() {
    super('notFound() was called while rendering.')
    this.name = 'AtelierNotFound'
  }
}

export class AtelierServerOnlyError extends Error {
  readonly digest: string
  constructor(readonly api: string, guidance = '') {
    super(`${api} is server-only and unavailable in the Atelier preview.${guidance ? ' ' + guidance : ''}`)
    this.name = 'AtelierServerOnlyError'
    this.digest = `${SERVER_ONLY_DIGEST};${api}`
  }
}

/** The redirect target of a control error, if it is one. */
export function redirectTarget(error: SerializedError): string | null {
  return error.digest?.startsWith(REDIRECT_DIGEST + ';') ? error.digest.slice(REDIRECT_DIGEST.length + 1) : null
}

/** printf-style formatting of console arguments, enough to read React's messages. */
export function formatConsole(args: readonly unknown[]): string {
  const [first, ...rest] = args
  if (typeof first !== 'string') return args.map(String).join(' ')
  let index = 0
  const text = first.replace(/%[sdifoOc]/g, (token) => {
    if (token === '%c') { index++; return '' }
    return index < rest.length ? String(rest[index++]) : token
  })
  return [text, ...rest.slice(index).map(String)].join(' ')
}

export function installErrorCapture(options: {
  record: (source: ErrorSource, error: SerializedError) => void
  asyncComponent: (name: string) => void
}): void {
  window.addEventListener('error', (event) => {
    if (!(event instanceof ErrorEvent)) return
    options.record('window', serializeError(event.error ?? event.message))
  })
  window.addEventListener('unhandledrejection', (event) => {
    options.record('rejection', serializeError(event.reason))
  })
  const original = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    const text = formatConsole(args)
    const match = ASYNC_COMPONENT.exec(text)
    if (match) options.asyncComponent(match[1].trim() || 'A component')
    original(...args)
  }
}
