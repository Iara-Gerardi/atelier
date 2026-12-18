import type { FrameViewport, StateKey } from './registry/types'
import type { FrameInfo } from './runtime/protocol'
import type { VariantValues } from './variants'
import FrameHost from './host/FrameHost'

interface ComponentCanvasProps {
  entry: FrameInfo
  activeState: StateKey
  variants: VariantValues
  viewport: FrameViewport
  onViewportChange: (viewport: FrameViewport) => void
}

/** Live frame mode: one state of one frame in its own frame document. */
export default function ComponentCanvas({ entry, activeState, variants, viewport, onViewportChange }: ComponentCanvasProps) {
  const stateKey = activeState in entry.states ? activeState : Object.keys(entry.states)[0]
  const description = entry.states[stateKey]?.description
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {description && <p className="sr-only">{description}</p>}
      <FrameHost
        frame={entry}
        stateKey={stateKey}
        variants={variants}
        viewport={viewport}
        onViewportChange={onViewportChange}
      />
    </div>
  )
}
