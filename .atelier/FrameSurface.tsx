import { useEffect, useRef, type ReactNode } from 'react'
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
  const surface = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = surface.current!
    const update = () => {
      const visible = el.innerText.trim() || [...el.querySelectorAll('*')].some(node => {
        const rect = node.getBoundingClientRect()
        return rect.width && rect.height && getComputedStyle(node).visibility !== 'hidden'
      })
      el.toggleAttribute('data-atelier-empty', !visible)
    }
    let timer = window.setTimeout(update, 700)
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(update, 150)
    })
    observer.observe(el, { childList: true, subtree: true, characterData: true })
    return () => { observer.disconnect(); clearTimeout(timer) }
  }, [renderKey])
  return (
    <div
      key={renderKey}
      ref={surface}
      data-atelier-frame={frameName}
      data-atelier-state={stateKey}
      data-atelier-preview
      style={{ contain: 'layout paint', minHeight: 0, minWidth: 0 }}
      className="relative flex flex-1 items-center justify-center overflow-auto bg-white p-10"
    >
      <FrameErrorBoundary frameName={frameName} stateKey={stateKey}>
        {children}
      </FrameErrorBoundary>
    </div>
  )
}
