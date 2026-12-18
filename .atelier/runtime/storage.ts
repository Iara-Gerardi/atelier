/**
 * Per-document storage isolation (A8). Installed before project code: each
 * frame document gets in-memory `localStorage`, `sessionStorage` and
 * `document.cookie`, IndexedDB names namespaced to the document, and no
 * cross-document channels (BroadcastChannel, service workers). Nothing a
 * frame stores survives the document or reaches the shell or another frame.
 */

export interface StorageRuntime {
  /** Replace the contents with a state's seed (called before render). */
  seed(seed: { local?: Record<string, string>; session?: Record<string, string>; cookies?: Record<string, string> }): void
}

/** In-memory implementation of the Web Storage API, including named-property access. */
export function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map<string, string>(Object.entries(initial))
  const api = {
    get length() { return data.size },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => (data.has(String(key)) ? data.get(String(key))! : null),
    setItem: (key: string, value: string) => { data.set(String(key), String(value)) },
    removeItem: (key: string) => { data.delete(String(key)) },
    clear: () => { data.clear() },
  }
  const base: object = typeof Storage === 'undefined' ? {} : Object.create(Storage.prototype)
  Object.defineProperties(base, Object.getOwnPropertyDescriptors(api))
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver)
      return data.has(prop) ? data.get(prop) : undefined
    },
    set(target, prop, value) {
      if (typeof prop === 'symbol' || prop in target) return Reflect.set(target, prop, value)
      data.set(prop, String(value))
      return true
    },
    deleteProperty(target, prop) {
      if (typeof prop === 'symbol' || prop in target) return Reflect.deleteProperty(target, prop)
      data.delete(prop)
      return true
    },
    has(target, prop) {
      return typeof prop === 'string' && data.has(prop) ? true : Reflect.has(target, prop)
    },
    ownKeys() {
      return [...data.keys()]
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === 'string' && data.has(prop)) return { value: data.get(prop), enumerable: true, configurable: true, writable: true }
      return Reflect.getOwnPropertyDescriptor(target, prop)
    },
  }) as Storage
}

/** Minimal cookie jar with `document.cookie` semantics (name=value; attributes ignored except expiry). */
export class CookieJar {
  private readonly cookies = new Map<string, string>()

  constructor(initial: Record<string, string> = {}) {
    for (const [name, value] of Object.entries(initial)) this.cookies.set(name, value)
  }

  read(): string {
    return [...this.cookies].map(([name, value]) => (name ? `${name}=${value}` : value)).join('; ')
  }

  write(raw: string): void {
    const [pair, ...attributes] = String(raw).split(';')
    const at = pair.indexOf('=')
    const name = (at === -1 ? '' : pair.slice(0, at)).trim()
    const value = (at === -1 ? pair : pair.slice(at + 1)).trim()
    const expired = attributes.some(attribute => {
      const [key, ...rest] = attribute.split('=')
      const val = rest.join('=').trim()
      if (key.trim().toLowerCase() === 'max-age') return Number(val) <= 0
      if (key.trim().toLowerCase() === 'expires') return Date.parse(val) <= Date.now()
      return false
    })
    if (expired) this.cookies.delete(name)
    else this.cookies.set(name, value)
  }
}

export function installStorage(options: {
  documentId: string
  blocked: (api: string, detail?: string) => void
}): StorageRuntime {
  let local = createMemoryStorage()
  let session = createMemoryStorage()
  let jar = new CookieJar()
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => local })
  Object.defineProperty(window, 'sessionStorage', { configurable: true, get: () => session })
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => jar.read(),
    set: (value: string) => jar.write(value),
  })

  // IndexedDB: every database name is namespaced to this document and deleted when it goes away.
  const idb = window.indexedDB
  if (idb) {
    const prefix = `atelier:${options.documentId}:`
    const opened = new Set<string>()
    const realOpen = idb.open.bind(idb)
    const realDelete = idb.deleteDatabase.bind(idb)
    const realList = typeof idb.databases === 'function' ? idb.databases.bind(idb) : null
    idb.open = ((name: string, version?: number) => {
      opened.add(prefix + name)
      return version === undefined ? realOpen(prefix + name) : realOpen(prefix + name, version)
    }) as typeof idb.open
    idb.deleteDatabase = (name: string) => realDelete(prefix + name)
    if (realList) {
      idb.databases = async () => (await realList())
        .filter(info => info.name?.startsWith(prefix))
        .map(info => ({ ...info, name: info.name!.slice(prefix.length) }))
    }
    window.addEventListener('pagehide', () => { for (const name of opened) realDelete(name) })
  }

  if ('BroadcastChannel' in window) {
    window.BroadcastChannel = class IsolatedBroadcastChannel extends EventTarget {
      onmessage: ((event: MessageEvent) => void) | null = null
      onmessageerror: ((event: MessageEvent) => void) | null = null
      constructor(readonly name: string) {
        super()
        options.blocked('BroadcastChannel', name)
      }
      postMessage() {}
      close() {}
    } as unknown as typeof BroadcastChannel
  }
  const serviceWorker = navigator.serviceWorker
  if (serviceWorker) {
    serviceWorker.register = ((url: string | URL) => {
      options.blocked('serviceWorker.register', String(url))
      return Promise.reject(new DOMException('Service workers are disabled in Atelier frames.', 'SecurityError'))
    }) as typeof serviceWorker.register
  }

  return {
    seed(seed) {
      local = createMemoryStorage(seed.local)
      session = createMemoryStorage(seed.session)
      jar = new CookieJar(seed.cookies)
    },
  }
}
