/**
 * Eager registry of every frame and scene. Used by the overview stage
 * document and by the dev server's `/api/registry` endpoint (SSR). The shell
 * must not import it: it evaluates every project module. The shell reads the
 * frame manifest (`registry/manifest.ts`) and `registry/scenes.ts` instead.
 */
import { createElement, Fragment, type ComponentType } from 'react'
import type {
  ComponentState,
  FrameMeta,
  ProviderProps,
  RegistryEntry,
  SceneDef,
  SceneEntry,
  SceneMeta,
  StateKey,
  VariantKey,
  VariantValues,
} from './types'

type FrameModule = {
  default: Record<StateKey, ComponentState<VariantKey>>
  meta: FrameMeta<VariantKey>
}

type SceneModule = {
  default: SceneDef
  meta: SceneMeta
}

const frameMods = {
  ...import.meta.glob<FrameModule>('atelier:oldframes/**/*.frame.tsx', { eager: true }),
  ...import.meta.glob<FrameModule>('atelier:frames/**/*.frame.tsx', { eager: true }),
}
const sceneMods = {
  ...import.meta.glob<SceneModule>('atelier:oldscenes/**/*.scene.tsx', { eager: true }),
  ...import.meta.glob<SceneModule>('atelier:scenes/**/*.scene.tsx', { eager: true }),
}

const providers = import.meta.glob<{ default?: ComponentType<ProviderProps>; variants?: readonly string[] }>('atelier:project/providers.tsx', { eager: true })
const providerModule = Object.values(providers)[0]
const Wrapper = providerModule?.default

/** Axes exported by `atelier/providers.tsx`; they apply to every frame. */
export const providerAxes: readonly string[] = providerModule?.variants ?? []

/** Renders a state's `render()` as a component, so a throw stays inside the caller's error boundary. */
function StateContent({ state, variants }: { state: ComponentState<VariantKey>; variants: VariantValues }) {
  return createElement(Fragment, null, state.render({ variants }))
}

function wrapStates(mod: FrameModule): FrameModule['default'] {
  return Object.fromEntries(Object.entries(mod.default).map(([stateKey, state]) => {
    const render: ComponentState<VariantKey>['render'] = ({ variants }) => {
      const content = createElement(StateContent, { state, variants })
      return Wrapper ? createElement(Wrapper, { frame: mod.meta.name, state: stateKey, variants, children: content }) : content
    }
    return [stateKey, { ...state, render }]
  }))
}

export const registry: RegistryEntry[] = Object.values(frameMods).map((mod) => ({
  ...mod.meta,
  variants: [...new Set([...providerAxes, ...(mod.meta.variants ?? [])])] as VariantKey[],
  states: wrapStates(mod),
}))

export const scenes: SceneEntry[] = Object.values(sceneMods).map((mod) => ({
  ...mod.meta,
  scene: mod.default,
}))
