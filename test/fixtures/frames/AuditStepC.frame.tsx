import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'
import { Step } from './steps'

export const meta: FrameMeta = { name: 'AuditStepC', category: 'Steps' }
const states: Record<StateKey, ComponentState> = {
  default: { render: () => <Step name="C" /> },
  done: { render: () => <Step name="C (done)" /> },
}
export default states
