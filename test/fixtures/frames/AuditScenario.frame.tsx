import { useEffect, useState } from 'react'
import type { ComponentState, FrameMeta, NetworkMock, StateKey } from '../../../.atelier/registry/types'

/** Scenario runtime (I1): network mocks, steps and checks, written like `atelier init` emits them. */
export const meta: FrameMeta = { name: 'AuditScenario', category: 'Scenarios' }

type Channel = { id: string; title: string }
function Channels() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [channels, setChannels] = useState<Channel[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  useEffect(() => {
    fetch('/api/channels').then((r) => r.json()).then(setChannels).catch(() => setError(true)).finally(() => setLoading(false))
  }, [])
  if (loading) return <p>Loading…</p>
  return (
    <div>
      {error && <p role="alert">Could not load channels</p>}
      {!error && channels.length === 0 && <p>No channels</p>}
      <ul>{channels.map((c) => <li key={c.id}><button type="button" onClick={() => setSelected(c.id)}>{c.title}</button></li>)}</ul>
      <button type="button" disabled={!selected}>Create canvas</button>
    </div>
  )
}

const ready: NetworkMock[] = [{ method: 'GET', url: '/api/channels', status: 200, json: [{ id: 'a', title: 'General' }], label: 'scenario · Channels.tsx:9' }]

const states: Record<StateKey, ComponentState> = {
  loading: {
    render: () => <Channels />,
    network: [{ method: 'GET', url: '/api/channels', pending: true }],
    scenario: { assert: [{ assert: 'mounts' }, { assert: 'text', text: 'Loading…' }] },
  },
  error: {
    render: () => <Channels />,
    network: [{ method: 'GET', url: '/api/channels', error: 'network' }],
    scenario: { assert: [{ assert: 'mounts' }, { assert: 'role', role: 'alert' }] },
  },
  selected: {
    render: () => <Channels />,
    network: ready,
    scenario: {
      steps: [{ action: 'click', target: { role: 'button', name: 'General' } }],
      assert: [{ assert: 'enabled', target: { role: 'button', name: 'Create canvas' } }],
    },
  },
  wrongText: {
    render: () => <Channels />,
    network: ready,
    scenario: { assert: [{ assert: 'text', text: 'No channels' }] },
  },
  missingStep: {
    render: () => <Channels />,
    network: ready,
    scenario: { steps: [{ action: 'click', target: { role: 'button', name: 'Archive' } }], assert: [{ assert: 'mounts' }] },
  },
}
export default states
