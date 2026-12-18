import type { SceneDef, SceneMeta } from '../../../../../.atelier/registry/types'

/** Hand-written three-node scene (A10): not in the `Auto` category, advanced through `to`. */
export const meta: SceneMeta = { name: 'Steps', category: 'Flows' }

const scene: SceneDef = {
  initial: 'a',
  nodes: {
    a: {
      frame: 'AuditStepA',
      state: 'default',
      outcomes: [
        { id: 'next', frame: 'AuditStepB', state: 'default', to: 'b', href: '/steps/[step]', trigger: 'Click Next', description: 'Go to step B' },
      ],
    },
    b: {
      frame: 'AuditStepB',
      state: 'default',
      outcomes: [
        { id: 'finish', frame: 'AuditStepC', state: 'done', to: 'c', trigger: 'auto', description: 'Dispatched by the frame through useSceneOutcome()' },
      ],
    },
    c: { frame: 'AuditStepC', state: 'done' },
  },
}
export default scene
