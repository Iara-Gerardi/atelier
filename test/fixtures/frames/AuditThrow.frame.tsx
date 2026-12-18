import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'AuditThrow', category: 'Errors' }
const ACCENTS: Record<string, { hex: string }> = { blue: { hex: '#00f' } }
function Boom(): never { throw new Error('child render error') }

const states: Record<StateKey, ComponentState> = {
  // Throws while the state is being rendered, not inside a component (A2).
  inrender: { render: () => <div style={{ color: ACCENTS['koi'].hex }}>x</div> },
  child: { render: () => <Boom /> },
}
export default states
