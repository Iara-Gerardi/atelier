/**
 * Frames that try to take over the page: portals, pointer locks, modal
 * dialogs, focus traps, key swallowing, alerts, scroll locks and global
 * leaks. None of them may block or restyle the workbench (A1).
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = { name: 'Hostile', category: 'Isolation' }

// Radix-like: portal into body, body pointer-events none, document Escape listener.
function Modal() {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    if (!open) return
    document.body.style.pointerEvents = 'none'
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => { document.body.style.pointerEvents = ''; document.removeEventListener('keydown', onKey) }
  }, [open])
  if (!open) return <p>closed</p>
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', pointerEvents: 'auto', zIndex: 50 }}>
      <div role="dialog" style={{ background: 'white', margin: 100, padding: 20 }}>Portal dialog content</div>
    </div>, document.body)
}

// Controlled from props: nothing inside the frame can close it.
function Controlled() {
  useEffect(() => {
    document.body.style.pointerEvents = 'none'
    document.body.style.overflow = 'hidden'
  }, [])
  return (
    <>
      <p>Underlying page</p>
      {createPortal(<div role="dialog" data-testid="controlled" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', pointerEvents: 'auto' }}>Controlled</div>, document.body)}
    </>
  )
}

function NativeDialog() {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onCancel={(event) => event.preventDefault()}>Native modal dialog</dialog>
}

function FocusTrap() {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    ref.current?.focus()
    const keep = (event: KeyboardEvent) => { if (event.key === 'Tab') { event.preventDefault(); ref.current?.focus() } }
    const refocus = (event: FocusEvent) => { if (!(event.target as Element).closest?.('button')) ref.current?.focus() }
    document.addEventListener('keydown', keep, true)
    document.addEventListener('focusin', refocus)
    return () => { document.removeEventListener('keydown', keep, true); document.removeEventListener('focusin', refocus) }
  }, [])
  return <button ref={ref}>Trapped</button>
}

function KeySwallow() {
  useEffect(() => {
    const swallow = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation() }
    window.addEventListener('keydown', swallow, true)
    return () => window.removeEventListener('keydown', swallow, true)
  }, [])
  return <p>Keys swallowed</p>
}

function Alerting() {
  useEffect(() => { window.alert('blocking alert'); window.open('https://example.com') }, [])
  return <p>Alerted</p>
}

function ScrollLock() {
  useEffect(() => {
    document.documentElement.style.overflow = 'hidden'
    const stop = (event: WheelEvent) => event.preventDefault()
    window.addEventListener('wheel', stop, { passive: false })
    return () => window.removeEventListener('wheel', stop)
  }, [])
  return <p>Scroll locked</p>
}

function Leak() {
  useEffect(() => {
    const toast = document.createElement('div')
    toast.id = 'toast-root'
    toast.textContent = 'LEAKED TOAST'
    document.body.append(toast)
    document.documentElement.classList.add('dark')
    document.title = 'Hijacked title'
    localStorage.setItem('leak', '1')
  }, [])
  return <p>Leaky</p>
}

const states: Record<StateKey, ComponentState> = {
  portal: { render: () => <Modal /> },
  controlled: { render: () => <Controlled /> },
  dialog: { render: () => <NativeDialog /> },
  focusTrap: { render: () => <FocusTrap /> },
  keySwallow: { render: () => <KeySwallow /> },
  alert: { render: () => <Alerting /> },
  scrollLock: { render: () => <ScrollLock /> },
  leak: { render: () => <Leak /> },
}
export default states
