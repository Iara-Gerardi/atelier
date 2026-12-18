import type { SceneDef, SceneMeta } from '../../../../../.atelier/registry/types'

export const meta: SceneMeta = { name: 'Verify', category: 'Flows' }

const scene: SceneDef = {
  initial: 'verify',
  nodes: {
    verify: {
      frame: 'AuditNav',
      state: 'default',
      outcomes: [
        { id: 'login', frame: 'AuditViewport', state: 'default', trigger: 'Click the login link', description: 'Go to login', href: '/en/login', default: true },
      ],
    },
  },
}
export default scene
