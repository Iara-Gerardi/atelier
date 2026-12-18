import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

/** One state per outcome kind (A5). */
export const meta: FrameMeta = { name: 'AuditOutcome', category: 'Errors' }

function Boom(): never { throw new Error('boom') }
function Redirecting(): never { redirect('/login') }
function ServerOnly() { cookies(); return null }

const states: Record<StateKey, ComponentState> = {
  ready: { render: () => <p>All good</p> },
  empty: { render: () => null },
  renderError: { render: () => <Boom /> },
  appError: { render: () => <p role="alert">Failed to load channels</p> },
  brokenMedia: { render: () => <img src="/missing-image.png" alt="hero" width={120} height={80} /> },
  redirect: { render: () => <Redirecting /> },
  serverOnly: { render: () => <ServerOnly /> },
}
export default states
