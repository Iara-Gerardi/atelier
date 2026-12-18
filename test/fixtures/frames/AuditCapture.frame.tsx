import { useEffect, useRef, useState } from 'react'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

/** Overview capture fixtures (A6, A7, A14). */
export const meta: FrameMeta = { name: 'AuditCapture', category: 'Capture' }

function Slow() {
  const [ready, setReady] = useState(false)
  useEffect(() => { const t = setTimeout(() => setReady(true), 400); return () => clearTimeout(t) }, [])
  return <p>{ready ? 'Loaded content' : '…'}</p>
}

function LateError() {
  const [failed, setFailed] = useState(false)
  useEffect(() => { const t = setTimeout(() => setFailed(true), 300); return () => clearTimeout(t) }, [])
  return failed ? <p role="alert">Failed to load channels</p> : <p>Loading channels</p>
}

function Painted() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const context = ref.current!.getContext('2d')!
    context.fillStyle = 'rgb(200, 30, 30)'
    context.fillRect(0, 0, 120, 60)
  }, [])
  return <canvas ref={ref} width={120} height={60} data-testid="painted" />
}

function Ticking() {
  const [n, setN] = useState(0)
  useEffect(() => { const t = setInterval(() => setN((v) => v + 1), 40); return () => clearInterval(t) }, [])
  return <p>Tick {n}</p>
}

function Leak() {
  useEffect(() => {
    const toast = document.createElement('div')
    toast.id = 'toast-root'
    toast.textContent = 'LEAKED TOAST'
    document.body.append(toast)
    document.documentElement.classList.add('dark')
  }, [])
  return <p>Leaky component</p>
}

function History() {
  useEffect(() => { history.replaceState(null, '', '?tab=photos') }, [])
  return <p>Tabs synced to the URL</p>
}

function CssInJs() {
  useEffect(() => {
    const style = document.createElement('style')
    style.textContent = '.cij { color: rgb(1, 2, 3); }'
    document.head.append(style)
  }, [])
  return <p className="cij">Styled at runtime</p>
}

function Gradient({ color }: { color: string }) {
  return (
    <svg width="80" height="40" data-testid="gradient">
      <defs><linearGradient id="g"><stop offset="0" stopColor={color} /><stop offset="1" stopColor={color} /></linearGradient></defs>
      <rect width="80" height="40" fill="url(#g)" />
    </svg>
  )
}

const states: Record<StateKey, ComponentState> = {
  slow: { render: () => <Slow /> },
  lateError: { render: () => <LateError /> },
  image: { render: () => <img src="/slow-image.png?ms=400" alt="delayed" /> },
  canvas: { render: () => <Painted /> },
  ticking: { render: () => <Ticking /> },
  leak: { render: () => <Leak /> },
  history: { render: () => <History /> },
  innocent: { render: () => <p>Innocent state</p> },
  cssInJs: { render: () => <CssInJs /> },
  red: { render: () => <Gradient color="rgb(255, 0, 0)" /> },
  blue: { render: () => <Gradient color="rgb(0, 0, 255)" /> },
  readySignal: {
    render: () => <Slow />,
    ready: (doc) => doc.body.innerText.includes('Loaded content'),
  },
}
export default states
