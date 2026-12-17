import { createElement, type ComponentType, type ReactNode } from 'react'
import type {
  ComponentState,
  FrameMeta,
  RegistryEntry,
  SceneDef,
  SceneEntry,
  SceneMeta,
  StateKey,
} from './types'

type FrameModule = {
  default: Record<StateKey, ComponentState>
  meta: FrameMeta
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

type Providers = ComponentType<{ frameName: string; stateKey: string; children: ReactNode }>
const providers = import.meta.glob<{ default: Providers }>('atelier:project/providers.tsx', { eager: true })
const Wrapper = Object.values(providers)[0]?.default

function wrapStates(mod: FrameModule): FrameModule['default'] {
  if (!Wrapper) return mod.default
  return Object.fromEntries(Object.entries(mod.default).map(([stateKey, state]) => {
    const render: ComponentState['render'] = context => createElement(Wrapper, {
      frameName: mod.meta.name, stateKey, children: state.render(context),
    })
    return [stateKey, { ...state, render }]
  }))
}

export const registry: RegistryEntry[] = Object.values(frameMods).map((mod) => ({
  ...mod.meta,
  states: wrapStates(mod),
}))

export const scenes: SceneEntry[] = Object.values(sceneMods).map((mod) => ({
  ...mod.meta,
  scene: mod.default,
}))
