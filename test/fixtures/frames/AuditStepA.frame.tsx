import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'
import { Step } from './steps'

export const meta: FrameMeta = { name: 'AuditStepA', category: 'Steps', route: { pattern: '/[locale]/steps/a' } }
const states: Record<StateKey, ComponentState> = {
  default: { render: () => <Step name="A" link="/en/steps/b/?ref=a" unmatched="/en/help/faq" /> },
}
export default states
