import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { applyLabOverrides, clearLabOverrides, highlightLabGroup, measureLabFrame } from '../ai/tools/lab/dom'
import type { LabExperiment, LabInventory, LabSession } from '../ai/tools/lab/schema'
import { useLab } from './LabContext'

interface LabFrameProps {
  frameName: string
  stateKey: string
  renderKey: string
  variants: Record<string, string>
  children: ReactNode
}

export default function LabFrame({
  frameName,
  stateKey,
  renderKey,
  variants,
  children,
}: LabFrameProps) {
  const lab = useLab()
  const ref = useRef<HTMLDivElement>(null)
  const [inventory, setInventory] = useState<LabInventory | null>(null)
  const [localSession, setLocalSession] = useState<LabSession | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!lab.enabled) {
      setInventory(null)
      setLocalSession(null)
      setError(null)
      lab.setSession(null)
      lab.setExperiments([])
      if (ref.current) clearLabOverrides(ref.current)
      return
    }

    let cancel = false
    setError(null)

    Promise.all([
      fetch(`/api/lab/inventory?frame=${encodeURIComponent(frameName)}`).then(async (res) => {
        const body = (await res.json()) as LabInventory & { error?: string }
        if (!res.ok) throw new Error(body.error ?? `Lab inventory failed (${res.status})`)
        return body
      }),
      fetch(`/api/lab/experiments?frame=${encodeURIComponent(frameName)}`).then(async (res) => {
        const body = (await res.json()) as { experiments?: LabExperiment[] }
        return res.ok ? body.experiments ?? [] : []
      }),
    ])
      .then(([inv, experiments]) => {
        if (cancel) return
        setInventory(inv)
        lab.setExperiments(experiments)
      })
      .catch((err: unknown) => {
        if (cancel) return
        const message = err instanceof Error ? err.message : String(err)
        setError(message)
        lab.setSession({
          schemaVersion: 1,
          frame: frameName,
          state: stateKey,
          variants,
          sourceFingerprint: 'error',
          interpreter: 'heuristic',
          cached: false,
          controls: [],
          presets: [],
          rejected: [{ id: 'error', label: 'Lab inspection failed', reason: message }],
        })
      })

    return () => {
      cancel = true
    }
  }, [lab.enabled, frameName, lab.refreshToken, lab.setSession, lab.setExperiments])

  useEffect(() => {
    const root = ref.current
    if (!lab.enabled || !inventory || !root) return
    let cancel = false
    let timer = 0

    const runInterpret = async () => {
      const measured = measureLabFrame(root, inventory.nodes)
      try {
        const res = await fetch('/api/lab/interpret', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frame: frameName,
            state: stateKey,
            variants,
            measures: measured.measures,
          }),
        })
        const body = (await res.json()) as LabSession & { error?: string }
        if (!res.ok) throw new Error(body.error ?? `Lab interpret failed (${res.status})`)
        if (!cancel) {
          setLocalSession(body)
          lab.setSession(body)
        }
      } catch (err: unknown) {
        if (cancel) return
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    void runInterpret()
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        void runInterpret()
      }, 60)
    })
    observer.observe(root, { childList: true, subtree: true })

    return () => {
      cancel = true
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [lab.enabled, inventory, renderKey, frameName, stateKey, lab.setSession])

  useEffect(() => {
    const root = ref.current
    if (!root) return
    if (!lab.enabled || !localSession) {
      clearLabOverrides(root)
      highlightLabGroup(root, [], [])
      return
    }
    applyLabOverrides(root, localSession.controls, lab.values, {
      compareOriginal: lab.compareOriginal,
    })
    const hot = localSession.controls.find((control) => control.id === lab.hotControlId)
    highlightLabGroup(root, hot?.members ?? [], hot?.copyMembers ?? [])
  }, [lab.enabled, lab.values, lab.compareOriginal, lab.hotControlId, localSession])

  function selectFromTarget(event: MouseEvent<HTMLDivElement>) {
    if (!lab.enabled || !localSession) return
    const target = event.target
    if (!(target instanceof Element)) return

    const copyEl = target.closest('[data-lab-copy]')
    const copyId = copyEl?.getAttribute('data-lab-copy')
    if (copyId) {
      const match = localSession.controls.find((item) => item.copyMembers.includes(copyId))
      if (match) {
        lab.setSelectedControlId(match.id)
        return
      }
    }

    const nodeEl = target.closest('[data-lab-node]')
    const nodeId = nodeEl?.getAttribute('data-lab-node')
    if (!nodeId) return
    const match = localSession.controls.find((item) => item.members.includes(nodeId))
    if (match) lab.setSelectedControlId(match.id)
  }

  return (
    <div
      key={renderKey}
      ref={ref}
      data-atelier-frame={frameName}
      data-atelier-state={stateKey}
      data-lab-root={lab.enabled ? frameName : undefined}
      onClick={lab.enabled ? selectFromTarget : undefined}
      className="relative flex flex-1 items-center justify-center overflow-auto bg-white p-10"
    >
      {lab.enabled && (
        <style>{`[data-lab-hot]{outline:2px solid #4f46e5;outline-offset:2px;}`}</style>
      )}
      {lab.enabled && error && (
        <div className="absolute right-4 top-4 max-w-sm rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}
      {children}
    </div>
  )
}
