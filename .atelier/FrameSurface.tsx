import type { ReactNode } from 'react'
import FrameErrorBoundary from './FrameErrorBoundary'

interface FrameSurfaceProps {
  frameName: string
  stateKey: string
  /** Changes whenever the frame, state or a relevant variant changes, so the frame remounts. */
  renderKey: string
  children: ReactNode
}

/**
 * Canvas surface for one rendered frame state. `data-atelier-frame/state` are
 * read by `atelier:coverage`; `data-atelier-preview` keeps the workbench's
 * chrome reset away from the host's components.
 */
export default function FrameSurface({ frameName, stateKey, renderKey, children }: FrameSurfaceProps) {
  return (
    <div
      key={renderKey}
      data-atelier-frame={frameName}
      data-atelier-state={stateKey}
      data-atelier-preview
      className="relative flex flex-1 items-center justify-center overflow-auto bg-white p-10"
    >
      <FrameErrorBoundary frameName={frameName} stateKey={stateKey}>
        {children}
      </FrameErrorBoundary>
    </div>
  )
}
