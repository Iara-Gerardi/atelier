/**
 * Atelier shim for `next/cache`. Revalidation has no meaning in the preview,
 * so these are recorded no-ops; `unstable_cache` returns the function as is.
 */
const calls: { api: string; arg?: string }[] = []

/** Calls made by the current frame document, for tests and debugging. */
export function atelierCacheCalls(): readonly { api: string; arg?: string }[] {
  return calls
}

export function revalidatePath(path: string): void { calls.push({ api: 'revalidatePath', arg: path }) }
export function revalidateTag(tag: string): void { calls.push({ api: 'revalidateTag', arg: tag }) }
export function unstable_noStore(): void { calls.push({ api: 'unstable_noStore' }) }
export const noStore = unstable_noStore
export function unstable_cache<T extends (...args: never[]) => unknown>(fn: T): T { return fn }
export function unstable_expireTag(tag: string): void { calls.push({ api: 'unstable_expireTag', arg: tag }) }
export function unstable_expirePath(path: string): void { calls.push({ api: 'unstable_expirePath', arg: path }) }
