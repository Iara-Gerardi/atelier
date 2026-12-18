import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'AuditHang', category: 'Isolation' }

// A bounded CPU hang (6 s) after a click, to exercise the heartbeat watchdog (A22).
function Hang() {
  return <button data-testid="hang" onClick={() => { const end = Date.now() + 6000; while (Date.now() < end) { /* busy */ } }}>Hang</button>
}

const states: Record<StateKey, ComponentState> = { default: { render: () => <Hang /> } }
export default states
