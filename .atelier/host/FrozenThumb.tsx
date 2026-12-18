/**
 * A frozen overview thumbnail rendered inside its own shadow root, styled by
 * the host stylesheet captured from the stage. Host CSS and duplicated ids
 * stay inside the cell instead of leaking into the workbench document.
 */
import { useLayoutEffect, useRef } from 'react'
import { thumbnailSheet } from '../SnapshotRenderer'

export default function FrozenThumb({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = host.current!
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    shadow.adoptedStyleSheets = [thumbnailSheet()]
    shadow.innerHTML = `<div data-atelier-preview style="display:contents">${html}</div>`
  }, [html])
  return <div ref={host} data-atelier-frozen="" inert className="pointer-events-none" />
}
