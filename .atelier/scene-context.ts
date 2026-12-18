import { createContext } from 'react'
import type { Outcome } from './registry/types'

/**
 * What a component inside a scene node can do with the node's outcomes. Read
 * it with `useSceneOutcome()` from `@iaragerardi/atelier/scene`.
 */
export interface SceneOutcomes {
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

/**
 * Internal: the frame runtime provides it only when the frame renders as a
 * scene node; standalone frames get `null`. Not part of the public entry.
 */
export const SceneOutcomeContext = createContext<SceneOutcomes | null>(null)
