import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'
import { Step } from './steps'

export const meta: FrameMeta = { name: 'AuditStepB', category: 'Steps' }
const states: Record<StateKey, ComponentState> = {
  default: { render: () => <Step name="B" auto="finish" /> },
}
export default states
