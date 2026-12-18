import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { VariantValues } from './variants'

export interface FrozenSnapshot {
  html: string
  width: number
  height: number
  /** Stage stylesheet text at capture time; moved into the shared thumbnail sheet. */
  css?: string
}

let hostCss = ''
let hostSheet: CSSStyleSheet | null = null

/**
 * One constructed stylesheet with the host's CSS as captured by the stage,
 * adopted by every thumbnail's shadow root (see `host/FrozenThumb.tsx`).
 */
export function thumbnailSheet(): CSSStyleSheet {
  hostSheet ??= new CSSStyleSheet()
  return hostSheet
}

function updateHostCss(css: string | undefined) {
  if (!css || css === hostCss) return
  hostCss = css
  // Shadow roots do not match :root or body; map them to :host so theme variables apply.
  thumbnailSheet().replaceSync(css.replace(/(^|[\s,}])(:root|html|body)(?=[\s,{.:[])/g, '$1:host'))
}

export interface SnapshotTask {
  key: string
  frame: string
  state: string
  variants: Partial<VariantValues>
}

const STAGE_WIDTH = 960
export type StageWindow = Window & {
  captureFrame?: (task: SnapshotTask, done: (snapshot: FrozenSnapshot) => void) => () => void
}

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

export function useFrozenSnapshots(tasks: readonly SnapshotTask[]): {
  snapshots: Record<string, FrozenSnapshot>
  stage: ReactNode
} {
  const [, bump] = useState(0)
  const stageRef = useRef<HTMLIFrameElement>(null)
  const [epoch, reset] = useState(0)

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
  useEffect(() => {
    if (!activeTask) return
    const task = activeTask
    const frame = stageRef.current!
    let dispose: (() => void) | undefined
    let finished = false
    const finish = (snap: FrozenSnapshot) => {
      if (finished) return
      finished = true
      updateHostCss(snap.css)
      snapshotCache.set(cacheKey(task.key), { html: snap.html, width: snap.width, height: snap.height })
      bump(n => n + 1)
    }
    const fail = () => {
      if (finished) return
      finish({ html: 'Preview interrupted or timed out', width: 280, height: 60 })
      reset(n => n + 1)
    }
    // The workbench and the staging document load independently. Never expose
    // callbacks to a page the component navigated to.
    const start = () => {
      try {
        const stage = frame.contentWindow as StageWindow | null
        if (!stage || finished || stage.location.href === 'about:blank') return
        if (stage.location.href !== frame.src) return fail()
        if (stage.captureFrame && !dispose) dispose = stage.captureFrame(task, finish)
      } catch { fail() }
    }
    const timeout = setTimeout(fail, 15000)
    frame.addEventListener('load', start)
    frame.addEventListener('atelier-ready', start)
    start()
    return () => {
      finished = true
      clearTimeout(timeout)
      frame.removeEventListener('load', start)
      frame.removeEventListener('atelier-ready', start)
      dispose?.()
    }
  }, [activeKey, epoch, hmrEpoch])

  const stage = activeTask ? (
    <iframe
      key={epoch}
      ref={stageRef}
      title="Atelier snapshot stage"
      src="/.atelier/index.html?atelier-stage"
      sandbox="allow-scripts allow-same-origin"
      aria-hidden="true"
      inert
      tabIndex={-1}
      style={{ position: 'fixed', left: -10000, top: 0, width: STAGE_WIDTH, height: 640,
        border: 0, opacity: 0, pointerEvents: 'none' }}
    />
  ) : null
  return { snapshots, stage }
}
