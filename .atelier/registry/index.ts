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

export const registry: RegistryEntry[] = Object.values(frameMods).map((mod) => ({
  ...mod.meta,
  states: mod.default,
}))

export const scenes: SceneEntry[] = Object.values(sceneMods).map((mod) => ({
  ...mod.meta,
  scene: mod.default,
}))
