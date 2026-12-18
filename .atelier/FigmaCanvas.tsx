import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from 'react'

export interface CanvasRect {
  x: number
  y: number
  width: number
  height: number
}

export interface FigmaCanvasHandle {
  fitAll: () => void
  focusRect: (rect: CanvasRect) => void
}

interface Camera {
  x: number
  y: number
  zoom: number
}

interface FigmaCanvasProps {
  contentWidth: number
  contentHeight: number
  /** Re-runs initial fit when this key changes (e.g. switching scenes). */
  fitKey?: string
  /**
   * Wait to auto-fit until bounds are ready (e.g. all initial snapshots
   * measured). Content stays hidden until that first fit, so the canvas opens
   * already framed instead of jumping from 100% to fit.
   */
  readyToFit?: boolean
  /** Shown in place of the content until the first fit. */
  loadingLabel?: string
  canvasRef?: Ref<FigmaCanvasHandle>
  onBackgroundClick?: () => void
  /** The part of the content currently in view (content coordinates), reported after the camera rests. */
  onVisibleRectChange?: (rect: CanvasRect) => void
  children: ReactNode
}

const MIN_ZOOM = 0.15
const MAX_ZOOM = 2.5
const FIT_PADDING = 64

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

export default function FigmaCanvas({
  contentWidth,
  contentHeight,
  fitKey = 'default',
  readyToFit = true,
  loadingLabel,
  canvasRef,
  onBackgroundClick,
  onVisibleRectChange,
  children,
}: FigmaCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<Camera>({ x: FIT_PADDING, y: FIT_PADDING, zoom: 1 })
  const [isPanning, setIsPanning] = useState(false)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [smoothTransition, setSmoothTransition] = useState(false)
  const dragState = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const fittedKeyRef = useRef<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [fitRetry, setFitRetry] = useState(0)

  const computeFitCamera = useCallback(
    (rect: CanvasRect, maxZoom = 1): Camera | null => {
      const vp = viewportRef.current
      if (!vp || rect.width <= 0 || rect.height <= 0) return null
      const vw = vp.clientWidth
      const vh = vp.clientHeight
      if (vw <= 0 || vh <= 0) return null

      const availW = Math.max(80, vw - FIT_PADDING * 2)
      const availH = Math.max(80, vh - FIT_PADDING * 2)
      const zoom = clampZoom(Math.min(maxZoom, availW / rect.width, availH / rect.height))
      const x = Math.round((vw - rect.width * zoom) / 2 - rect.x * zoom)
      const y = Math.round((vh - rect.height * zoom) / 2 - rect.y * zoom)
      return { x, y, zoom }
    },
    [],
  )

  const fitAll = useCallback(
    (animate = true): boolean => {
      const next = computeFitCamera(
        { x: 0, y: 0, width: contentWidth, height: contentHeight },
        1,
      )
      if (!next) return false
      setSmoothTransition(animate)
      setCamera(next)
      return true
    },
    [computeFitCamera, contentWidth, contentHeight],
  )

  const focusRect = useCallback(
    (rect: CanvasRect) => {
      const next = computeFitCamera(rect, 1)
      if (!next) return
      setSmoothTransition(true)
      setCamera(next)
    },
    [computeFitCamera],
  )

  useImperativeHandle(
    canvasRef,
    () => ({
      fitAll: () => fitAll(true),
      focusRect,
    }),
    [fitAll, focusRect],
  )

  useEffect(() => {
    fittedKeyRef.current = null
    setRevealed(false)
  }, [fitKey])

  useEffect(() => {
    if (!readyToFit || contentWidth <= 0 || contentHeight <= 0) return
    if (fittedKeyRef.current === fitKey) return
    if (!fitAll(false)) {
      // Viewport not laid out yet: try again on the next frame.
      const raf = window.requestAnimationFrame(() => setFitRetry((n) => n + 1))
      return () => window.cancelAnimationFrame(raf)
    }
    fittedKeyRef.current = fitKey
    setRevealed(true)
  }, [readyToFit, contentWidth, contentHeight, fitKey, fitAll, fitRetry])

  const onVisibleRef = useRef(onVisibleRectChange)
  onVisibleRef.current = onVisibleRectChange
  useEffect(() => {
    if (!revealed) return
    const timer = window.setTimeout(() => {
      const vp = viewportRef.current
      if (!vp) return
      onVisibleRef.current?.({
        x: -camera.x / camera.zoom,
        y: -camera.y / camera.zoom,
        width: vp.clientWidth / camera.zoom,
        height: vp.clientHeight / camera.zoom,
      })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [camera, revealed])

  useEffect(() => {
    // A16: Space pans only when the pointer is over the canvas or the canvas
    // has focus, and never steals Space from buttons, links or editors.
    function onKeyDown(e: KeyboardEvent) {
      if (e.code !== 'Space') return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, select, textarea, button, a, [role=button], [contenteditable=""], [contenteditable="true"]')) return
      const vp = viewportRef.current
      const inside = vp && (vp.matches(':hover') || vp.contains(document.activeElement))
      if (!inside) return
      e.preventDefault()
      setSpaceHeld(true)
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.code === 'Space') setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return

    function handleWheel(e: WheelEvent) {
      e.preventDefault()
      setSmoothTransition(false)

      if (e.ctrlKey || e.metaKey) {
        const bounds = vp!.getBoundingClientRect()
        const cursorX = e.clientX - bounds.left
        const cursorY = e.clientY - bounds.top
        const factor = Math.exp(-e.deltaY * 0.0045)

        setCamera((prev) => {
          const nextZoom = clampZoom(prev.zoom * factor)
          const worldX = (cursorX - prev.x) / prev.zoom
          const worldY = (cursorY - prev.y) / prev.zoom
          return {
            zoom: nextZoom,
            x: cursorX - worldX * nextZoom,
            y: cursorY - worldY * nextZoom,
          }
        })
      } else {
        setCamera((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }))
      }
    }

    vp.addEventListener('wheel', handleWheel, { passive: false })
    return () => vp.removeEventListener('wheel', handleWheel)
  }, [])

  function zoomAroundCenter(targetZoom: number) {
    const vp = viewportRef.current
    if (!vp) return
    const cx = vp.clientWidth / 2
    const cy = vp.clientHeight / 2
    setSmoothTransition(true)
    setCamera((prev) => {
      const nextZoom = clampZoom(targetZoom)
      const worldX = (cx - prev.x) / prev.zoom
      const worldY = (cy - prev.y) / prev.zoom
      return {
        zoom: nextZoom,
        x: cx - worldX * nextZoom,
        y: cy - worldY * nextZoom,
      }
    })
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const isMiddle = e.button === 1
    const isPrimary = e.button === 0
    if (!isMiddle && !isPrimary) return

    const target = e.target as HTMLElement
    const onInteractive = target.closest('[data-canvas-interactive="true"]')
    if (onInteractive && !isMiddle && !spaceHeld) return

    e.currentTarget.setPointerCapture(e.pointerId)
    setSmoothTransition(false)
    setIsPanning(true)
    dragState.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: camera.x,
      originY: camera.y,
      moved: false,
    }
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragState.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true
    setCamera((prev) => ({
      ...prev,
      x: drag.originX + dx,
      y: drag.originY + dy,
    }))
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragState.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const clickedBackground =
      !drag.moved && e.target === viewportRef.current
    dragState.current = null
    setIsPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (clickedBackground) onBackgroundClick?.()
  }

  const dotGap = Math.max(12, Math.round(20 * camera.zoom))
  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : spaceHeld
      ? 'cursor-grab'
      : 'cursor-default'

  return (
    <div
      ref={viewportRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`relative flex-1 overflow-hidden bg-[#f5f5f5] select-none ${cursorClass}`}
      style={{
        backgroundImage: 'radial-gradient(#d4d4d8 1px, transparent 1px)',
        backgroundSize: `${dotGap}px ${dotGap}px`,
        backgroundPosition: `${camera.x % dotGap}px ${camera.y % dotGap}px`,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: Math.max(1, contentWidth),
          height: Math.max(1, contentHeight),
          transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.zoom})`,
          transformOrigin: '0 0',
          transition: smoothTransition ? 'transform 220ms cubic-bezier(0.2, 0, 0, 1)' : 'none',
          visibility: revealed ? 'visible' : 'hidden',
        }}
      >
        {children}
      </div>

      {!revealed && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-xs text-gray-500"
        >
          <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
          {loadingLabel ?? 'Loading…'}
        </div>
      )}

      {/* Minimal Figma zoom controls */}
      {revealed && (
      <div
        role="toolbar"
        aria-label="Canvas zoom controls"
        data-canvas-interactive="true"
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-4 right-4 z-20 flex items-center gap-0.5 rounded-lg border border-gray-200/90 bg-white/95 p-1 text-xs text-gray-600 shadow-sm backdrop-blur"
      >
        <button
          type="button"
          onClick={() => zoomAroundCenter(camera.zoom / 1.25)}
          aria-label="Zoom out"
          title="Zoom out"
          className="flex h-6 w-6 items-center justify-center rounded text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <span aria-hidden="true">−</span>
        </button>
        <button
          type="button"
          onClick={() => zoomAroundCenter(1)}
          aria-label={`Zoom ${Math.round(camera.zoom * 100)}%, reset to 100%`}
          title="Reset zoom to 100%"
          className="min-w-12 rounded px-1.5 py-0.5 text-center font-mono text-[11px] text-gray-700 transition-colors hover:bg-gray-100"
        >
          {Math.round(camera.zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => zoomAroundCenter(camera.zoom * 1.25)}
          aria-label="Zoom in"
          title="Zoom in"
          className="flex h-6 w-6 items-center justify-center rounded text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <span aria-hidden="true">+</span>
        </button>
        <div aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-gray-200" />
        <button
          type="button"
          onClick={() => fitAll(true)}
          aria-label="Zoom to fit"
          title="Zoom to fit"
          className="flex h-6 w-6 items-center justify-center rounded text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2.5 6V3.5A1 1 0 0 1 3.5 2.5H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      )}
    </div>
  )
}
