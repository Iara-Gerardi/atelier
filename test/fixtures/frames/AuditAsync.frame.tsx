import { Suspense } from 'react'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'AuditAsync', category: 'Network' }

// An async component inside a client tree: React re-invokes it in a loop (A4).
async function PublicCanvas() {
  const res = await fetch('/backend/audit-data?x=1')
  const data = await res.json()
  return <div>Loaded {String(data.n)}</div>
}

const states: Record<StateKey, ComponentState> = {
  default: {
    render: () => <Suspense fallback={null}><PublicCanvas /></Suspense>,
    network: [{ url: '/backend/audit-data', json: { n: 1 } }],
  },
}
export default states
