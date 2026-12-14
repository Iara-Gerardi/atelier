import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'

export interface FrozenSnapshot {
  html: string
  width: number
  height: number
}

export interface SnapshotTask {
  key: string
  render: () => ReactNode
}

const STAGE_WIDTH = 960
const SETTLE_MS = 40

const snapshotCache = new Map<string, FrozenSnapshot>()
let hmrEpoch = 0
const hmrListeners = new Set<() => void>()

if (import.meta.hot) {
  import.meta.hot.on('vite:afterUpdate', () => {
    hmrEpoch += 1
    snapshotCache.clear()
    for (const notify of hmrListeners) notify()
  })
}

function cacheKey(key: string): string {
  return `${hmrEpoch}::${key}`
}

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
    <div className="h-24 w-72 animate-pulse rounded-xl border border-gray-200 bg-white p-4" />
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

function resolveVisualTarget(slot: HTMLDivElement): Element | null {
  const first = slot.firstElementChild
  if (!first) return null

  const firstStyle = window.getComputedStyle(first)
  if (firstStyle.maxWidth !== 'none' && firstStyle.maxWidth.endsWith('px')) {
    slot.style.width = '100%'
    return first
  }

  // Unwrap a bare `<div key="...">` wrapper around a `max-w-*` container (e.g. HomePage)
  if (
    first.tagName === 'DIV' &&
    first.className.trim() === '' &&
    first.children.length === 1
  ) {
    const inner = first.firstElementChild!
    const innerStyle = window.getComputedStyle(inner)
    if (innerStyle.maxWidth !== 'none' && innerStyle.maxWidth.endsWith('px')) {
      slot.style.width = '100%'
      return inner
    }
  }

  return first
}

function captureSlot(slot: HTMLDivElement): FrozenSnapshot {
  slot.style.width = 'auto'
  const target = resolveVisualTarget(slot)
  if (!target) {
    return { html: '', width: 240, height: 120 }
  }

  const rect = target.getBoundingClientRect()
  const width = Math.max(40, Math.ceil(rect.width))
  const height = Math.max(24, Math.ceil(rect.height))

  const clone = target.cloneNode(true) as HTMLElement
  syncFormControlState(target, clone)
  clone.style.marginLeft = '0px'
  clone.style.marginRight = '0px'

  return {
    html: clone.outerHTML,
    width,
    height,
  }
}

export function useFrozenSnapshots(tasks: readonly SnapshotTask[]): {
  snapshots: Record<string, FrozenSnapshot>
  stage: ReactNode
} {
  const [, bump] = useState(0)
  const slotRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onHmr = () => bump((n) => n + 1)
    hmrListeners.add(onHmr)
    return () => {
      hmrListeners.delete(onHmr)
    }
  }, [])

  const snapshots: Record<string, FrozenSnapshot> = {}
  let activeTask: SnapshotTask | undefined
  for (const task of tasks) {
    const hit = snapshotCache.get(cacheKey(task.key))
    if (hit) {
      snapshots[task.key] = hit
    } else if (!activeTask) {
      activeTask = task
    }
  }

  const activeKey = activeTask?.key

  const commitSnapshot = useCallback((key: string, snap: FrozenSnapshot) => {
    snapshotCache.set(cacheKey(key), snap)
    bump((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!activeKey) return
    let cancelled = false
    let raf1 = 0
    let raf2 = 0

    const timer = window.setTimeout(() => {
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (cancelled || !slotRef.current) return
          const snap = captureSlot(slotRef.current)
          commitSnapshot(activeKey, snap)
        })
      })
    }, SETTLE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [activeKey, commitSnapshot])

  const stage = activeTask ? (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: -10000,
        top: 0,
        width: STAGE_WIDTH,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'flex-start',
        opacity: 0,
        pointerEvents: 'none',
        zIndex: -1,
      }}
    >
      <div key={activeTask.key} ref={slotRef} data-atelier-preview>
        <ErrorBoundary FallbackComponent={SnapshotErrorFallback}>
          <Suspense fallback={<SnapshotSuspenseFallback />}>
            {activeTask.render()}
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  ) : null

  return { snapshots, stage }
}
