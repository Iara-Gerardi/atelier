/**
 * An overview thumbnail: the frozen snapshot rendered inside its own shadow
 * root with the stylesheets captured from its document, scaled to fit a
 * fixed cell box, plus the same outcome badge the live frame shows (I2).
 * Host CSS and duplicated ids stay inside the cell instead of leaking into
 * the workbench document.
 */
import { useLayoutEffect, useRef } from 'react'
import { KIND_LABELS } from '../runtime/diagnose'
import type { Thumbnail } from '../SnapshotRenderer'
import { OutcomeBadge } from './FrameHost'

type ShadowWithHtml = ShadowRoot & { setHTMLUnsafe?: (html: string) => void }

function Frozen({ html, sheets }: { html: string; sheets: CSSStyleSheet[] }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = host.current!
    const shadow = (element.shadowRoot ?? element.attachShadow({ mode: 'open' })) as ShadowWithHtml
    shadow.adoptedStyleSheets = sheets
    const content = `<div data-atelier-preview style="display:contents">${html}</div>`
    // setHTMLUnsafe parses declarative shadow roots captured from the frame.
    if (shadow.setHTMLUnsafe) shadow.setHTMLUnsafe(content)
    else shadow.innerHTML = content
  }, [html, sheets])
  return <div ref={host} data-atelier-frozen="" />
}

/** A frozen thumbnail fitted into `box` (never scaled up). */
export default function FrozenThumb({ result, box, label }: { result: Thumbnail | undefined; box: { width: number; height: number }; label: string }) {
  const snapshot = result?.snapshot
  // A capture that did not settle is shown as waiting, whatever it looked like at the deadline.
  const diagnosis = result && !result.final && result.diagnosis.kind === 'ready'
    ? { ...result.diagnosis, kind: 'waiting' as const, detail: result.diagnosis.evidence.find((line) => line.startsWith('pending: '))?.slice(9) ?? 'did not settle (the page kept changing)' }
    : result?.diagnosis
  const scale = snapshot ? Math.min(1, box.width / snapshot.width, box.height / snapshot.height) : 1
  const showBadge = diagnosis && diagnosis.kind !== 'ready'
  return (
    <div
      data-atelier-thumb={label}
      data-atelier-outcome={diagnosis?.kind ?? 'pending'}
      data-atelier-final={result?.final ? '' : undefined}
      style={{ width: box.width, height: box.height }}
      className="relative overflow-hidden rounded-md bg-white"
    >
      {snapshot ? (
        <div
          inert
          className="pointer-events-none absolute left-1/2 top-1/2"
          style={{ width: snapshot.width, height: snapshot.height, transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: 'center' }}
        >
          <Frozen html={snapshot.html} sheets={snapshot.sheets} />
        </div>
      ) : (
        <div className="absolute inset-0 flex animate-pulse items-center justify-center bg-gray-200/70 text-[11px] text-gray-500">
          {result ? KIND_LABELS[result.diagnosis.kind] : 'Capturing…'}
        </div>
      )}
      {showBadge && (
        <div className="pointer-events-none absolute left-1.5 top-1.5 max-w-[calc(100%-12px)]">
          <OutcomeBadge diagnosis={diagnosis} className="shadow-sm" />
        </div>
      )}
    </div>
  )
}
