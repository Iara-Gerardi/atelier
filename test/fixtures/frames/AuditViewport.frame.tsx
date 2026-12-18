import { useEffect, useState } from 'react'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'AuditViewport', category: 'Layout', viewport: 'mobile' }

function Size() {
  const [text, setText] = useState('')
  useEffect(() => setText('mobile=' + matchMedia('(max-width: 480px)').matches + ' width=' + innerWidth), [])
  return <p data-testid="size">{text}</p>
}

const states: Record<StateKey, ComponentState> = { default: { render: () => <Size /> } }
export default states
