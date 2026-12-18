/**
 * Public scene runtime, published as `@iaragerardi/atelier/scene`. Inside the
 * preview the specifier resolves to this file, so components and the frame
 * runtime share one context instance.
 */
import { useContext } from 'react'
import { SceneOutcomeContext, type SceneOutcomes } from './scene-context'

export type { SceneOutcomes }

/**
 * The outcomes of the scene node this component renders in, or `null` outside
 * a scene. Use it to dispatch a `trigger: 'auto'` outcome when a mocked request
 * settles, or to turn a button into the node's outcome menu.
 */
export function useSceneOutcome(): SceneOutcomes | null {
  return useContext(SceneOutcomeContext)
}
