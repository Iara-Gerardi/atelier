/**
 * Lazy access to the project's Atelier modules. Only documents that run
 * project code import this file (frame documents, the manifest document and
 * the overview stage); the shell never does. Each frame document loads just
 * the one frame module it renders.
 */
import type { ComponentType } from 'react'
import type {
  ComponentState,
  FrameMeta,
  NetworkMock,
  NetworkPolicy,
  ProviderProps,
  StateKey,
  VariantKey,
} from '../registry/types'

export interface FrameModule {
  default: Record<StateKey, ComponentState<VariantKey>>
  meta: FrameMeta<VariantKey>
}

export interface ProvidersModule {
  default?: ComponentType<ProviderProps>
  /** Axes that apply to every frame. */
  variants?: readonly string[]
}

export interface NetworkModule {
  default?: readonly NetworkMock[]
  policy?: NetworkPolicy
}

type Loader<T> = () => Promise<T>

export const frameLoaders: Record<string, Loader<FrameModule>> = {
  ...import.meta.glob<FrameModule>('atelier:oldframes/**/*.frame.tsx'),
  ...import.meta.glob<FrameModule>('atelier:frames/**/*.frame.tsx'),
}

const providerLoaders = import.meta.glob<ProvidersModule>('atelier:project/providers.tsx')
const networkLoaders = import.meta.glob<NetworkModule>('atelier:project/network.ts')

export async function loadProviders(): Promise<ProvidersModule> {
  const load = Object.values(providerLoaders)[0]
  return load ? load() : {}
}

export async function loadProjectNetwork(): Promise<NetworkModule> {
  const load = Object.values(networkLoaders)[0]
  return load ? load() : {}
}

export async function loadFrame(file: string): Promise<FrameModule> {
  const load = frameLoaders[file]
  if (!load) throw new Error(`Atelier: no frame module "${file}". It may have been renamed or deleted; reload the workbench.`)
  return load()
}

type ModulesListener = (next: typeof import('./modules')) => void
const listeners = new Set<ModulesListener>()

/**
 * Called when a frame module, the providers, the network file, or anything
 * they import changes (this module is the HMR boundary for project code, so
 * edits never force the shell to reload).
 */
export function onModulesChanged(listener: ModulesListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

if (import.meta.hot) {
  import.meta.hot.accept((next) => {
    if (!next) return
    for (const listener of listeners) listener(next as unknown as typeof import('./modules'))
  })
}
