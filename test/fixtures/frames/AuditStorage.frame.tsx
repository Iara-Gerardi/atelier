import { useState } from 'react'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'AuditStorage', category: 'Storage' }

function Onboarding({ mark }: { mark: boolean }) {
  const [seen] = useState(() => localStorage.getItem('audit-onboarded') === '1')
  if (mark) localStorage.setItem('audit-onboarded', '1')
  return <div data-testid="storage">{seen ? 'already onboarded' : 'first visit'} · cookie={document.cookie || 'none'}</div>
}

const states: Record<StateKey, ComponentState> = {
  firstVisit: { render: () => <Onboarding mark={false} /> },
  completes: { render: () => <Onboarding mark /> },
  seeded: { render: () => <Onboarding mark={false} />, storage: { local: { 'audit-onboarded': '1' } }, cookies: { session: 'abc' } },
}
export default states
