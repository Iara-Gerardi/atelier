import { useLocale } from '../e2e-app/atelier/providers'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

// No meta.variants: the locale axis applies because providers.tsx exports it (A11).
export const meta: FrameMeta = { name: 'AuditLocale', category: 'Variants' }

function Greeting() {
  return <p data-testid="greeting">{useLocale() === 'es' ? 'Hola' : 'Hello'}</p>
}

const states: Record<StateKey, ComponentState> = { default: { render: () => <Greeting /> } }
export default states
