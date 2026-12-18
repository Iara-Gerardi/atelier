import { createContext, useContext } from 'react'
import type { Outcome } from './registry/types'

/**
 * Bridges a scene's active node to components inside the frame document that
 * expose its outcomes (today: the mocked `@/components/ui/Button`). The frame
 * runtime provides it from the bridge only when the frame renders as a scene
 * node; standalone frames get `null` and keep their normal behavior.
 */
export interface SceneActionContextValue {
  /** Outcomes of the node, in declaration order (frame transitions only). */
  outcomes: Outcome[]
  /** Ask the workbench to dispatch an outcome by id. */
  dispatch: (outcomeId: string) => void
  /**
   * Report a navigation to `target`; the workbench dispatches the outcome
   * whose `href` matches, or logs why none did. Returns `true` when the
   * navigation was handed to the workbench (`false` when it only changed the
   * frame's own query or hash). The `next/link` and `next/navigation` shims
   * already do this for `<Link>` and `router.push/replace`.
   */
  dispatchByHref: (target: string) => boolean
}

export const SceneActionContext = createContext<SceneActionContextValue | null>(null)

/** The active scene action handle, or `null` outside a scene. */
export function useSceneAction(): SceneActionContextValue | null {
  return useContext(SceneActionContext)
}

/**
 * Public alias of {@link useSceneAction}, e.g. to dispatch an `auto` outcome
 * from an effect when a mocked promise settles.
 */
export const useSceneOutcome = useSceneAction
