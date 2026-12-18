import { Suspense } from 'react'
import type { Root } from 'react-dom/client'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { registry } from './registry'
import { defaultVariants } from './variants'
import type { SnapshotTask, FrozenSnapshot, StageWindow } from './SnapshotRenderer'

function SnapshotErrorFallback({ error }: FallbackProps) {
  return (
    <div className="w-80 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
      <p className="font-semibold">Render error</p>
      <p className="mt-1 opacity-80">
        {error instanceof Error ? error.message : String(error)}
      </p>
    </div>
  )
}

function SnapshotSuspenseFallback() {
  return (
    <div data-pending="" className="h-24 w-72 animate-pulse rounded-xl border border-gray-200 bg-white p-4" />
  )
}

function syncFormControlState(sourceRoot: Element, cloneRoot: Element) {
  const srcInputs = sourceRoot.querySelectorAll('input')
  const dstInputs = cloneRoot.querySelectorAll('input')
  srcInputs.forEach((src, i) => {
    const dst = dstInputs[i]
    if (!dst) return
    if (src.type === 'checkbox' || src.type === 'radio') {
      if (src.checked) dst.setAttribute('checked', '')
      else dst.removeAttribute('checked')
    } else {
      dst.setAttribute('value', src.value)
    }
  })

  const srcTextareas = sourceRoot.querySelectorAll('textarea')
  const dstTextareas = cloneRoot.querySelectorAll('textarea')
  srcTextareas.forEach((src, i) => {
    const dst = dstTextareas[i]
    if (dst) dst.textContent = src.value
  })

  const srcSelects = sourceRoot.querySelectorAll('select')
  const dstSelects = cloneRoot.querySelectorAll('select')
  srcSelects.forEach((src, i) => {
    const dst = dstSelects[i]
    if (!dst) return
    const dstOptions = dst.querySelectorAll('option')
    Array.from(src.options).forEach((opt, idx) => {
      const dstOpt = dstOptions[idx]
      if (!dstOpt) return
      if (opt.selected) dstOpt.setAttribute('selected', '')
      else dstOpt.removeAttribute('selected')
    })
  })
}

function RenderTask({ task }: { task: SnapshotTask }) {
  const entry = registry.find(item => item.name === task.frame)
  if (!entry) throw new Error('Unknown frame: ' + task.frame)
  const state = entry.states[task.state] ?? Object.values(entry.states)[0]
  return state.render({ variants: { ...defaultVariants, ...task.variants } as never })
}

function snapshot(slot: HTMLElement): FrozenSnapshot {
  // Preserve fragments, text nodes and body portals, not just the first child.
  const clone = slot.cloneNode(true) as HTMLElement
  syncFormControlState(slot, clone)
  const roots = [slot]
  for (const portal of document.body.children) {
    if (portal.id === 'root' || portal.matches('script,style,link,[hidden]')) continue
    const copy = portal.cloneNode(true) as Element
    syncFormControlState(portal, copy)
    clone.append(copy)
    roots.push(portal as HTMLElement)
  }
  clone.querySelectorAll('script,style,link,meta,base,iframe,object,embed').forEach(node => node.remove())
  for (const element of clone.querySelectorAll('*')) {
    for (const name of element.getAttributeNames()) {
      if (/^on|^autofocus$|^autoplay$|^form$/i.test(name)) element.removeAttribute(name)
    }
  }
  if (slot.firstElementChild && (!slot.offsetHeight || !slot.offsetWidth)) {
    slot.style.width = '100%'
    slot.style.height = '100vh'
  }
  const rects = roots.map(node => node.getBoundingClientRect())
  const fixed = roots.some(node => [node, ...node.querySelectorAll('*')].some(el => getComputedStyle(el).position === 'fixed'))
  const width = fixed ? innerWidth : Math.ceil(Math.max(...rects.map(r => r.width)))
  const height = fixed ? innerHeight : Math.ceil(Math.max(...rects.map(r => r.height)))
  const painted = roots.some(node => [...node.querySelectorAll('*')].some(el => {
    const rect = el.getBoundingClientRect()
    return rect.width && rect.height && getComputedStyle(el).visibility !== 'hidden'
  }))
  if (!clone.innerHTML.trim() || (!painted && !slot.innerText.trim()) || !width || !height) {
    return { html: 'No visible output · check props or provider', width: 320, height: 48 }
  }
  return { html: clone.innerHTML, width: Math.max(40, width), height: Math.max(24, height), css: collectCss() }
}

/**
 * The stage's stylesheets as text (host CSS, CSS-in-JS injected at runtime,
 * fonts shims). Thumbnails render in shadow roots that adopt it, so host CSS
 * never applies to the workbench document (A1).
 */
function collectCss(): string {
  const parts: string[] = []
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) parts.push(rule.cssText)
    } catch {
      // Cross-origin stylesheet: unreadable, skipped.
    }
  }
  return parts.join('\n')
}

// Same-origin isolation for trusted project code. React, effects, body portals
// and history all belong to this document, never to the workbench.
export function installStage(root: Root) {
  const stage = window as StageWindow
  stage.captureFrame = (task, done) => {
    const started = performance.now()
    let timer = 0
    function capture() {
      const slot = document.querySelector<HTMLElement>('[data-atelier-slot]')
      const loading = slot && !slot.firstElementChild && /^loading\b/i.test(slot.innerText.trim())
      if ((!slot || loading || slot.querySelector('[data-pending]')) && performance.now() - started < 1200) {
        timer = window.setTimeout(capture, 50)
        return
      }
      done(slot && !slot.querySelector('[data-pending]') ? snapshot(slot)
        : { html: 'Still loading · open live frame', width: 260, height: 48 })
    }
    root.render(
      <div key={task.key} data-atelier-preview data-atelier-slot="" style={{ width: 'fit-content', maxWidth: '100%' }}>
        <ErrorBoundary FallbackComponent={SnapshotErrorFallback}>
          <Suspense fallback={<SnapshotSuspenseFallback />}>
            <RenderTask task={task} />
          </Suspense>
        </ErrorBoundary>
      </div>,
    )
    timer = window.setTimeout(capture, 65)
    return () => {
      clearTimeout(timer)
      root.render(null)
    }
  }
  window.frameElement?.dispatchEvent(new Event('atelier-ready'))
}
