import { useEffect, useState } from 'react'

interface Finding {
  code: string
  severity: 'error' | 'warning' | 'info'
  file: string
  message: string
}

interface Status {
  enabled?: boolean
  state: 'idle' | 'running' | 'ok' | 'failed'
  findings: Finding[]
  error?: string
}

/**
 * Live result of the project scan the dev server runs on every relevant file
 * change (see `ai/tools/project-graph/scan-plugin.ts`). Shows errors and
 * warnings: broken scene references, mock contract mismatches, invalid variants.
 */
export default function ScanStatus() {
  const [status, setStatus] = useState<Status | null>(null)
  const [open, setOpen] = useState(false)

  // Escape closes the popover first; the shell ignores an Escape already handled.
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  useEffect(() => {
    let alive = true
    fetch('/api/atelier-scan')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Status | null) => { if (alive && data) setStatus(data) })
      .catch(() => {})
    const onUpdate = (data: Status) => setStatus((prev) => ({ ...prev, ...data }))
    import.meta.hot?.on('atelier:scan', onUpdate)
    return () => {
      alive = false
      import.meta.hot?.off?.('atelier:scan', onUpdate)
    }
  }, [])

  if (!status || status.enabled === false) return null
  const errors = status.findings.filter((f) => f.severity === 'error').length
  const warnings = status.findings.length - errors
  const label =
    status.state === 'running' ? 'Scanning…'
      : status.state === 'failed' ? 'Scan failed'
        : status.state === 'idle' ? 'Scan pending'
          : errors + warnings === 0 ? 'Scan clean'
            : `${errors} errors · ${warnings} warnings`
  const tone = errors || status.state === 'failed'
    ? 'bg-red-600 text-white'
    : warnings ? 'bg-amber-400 text-gray-900' : 'bg-gray-700 text-gray-100'

  return (
    <div className="atelier-ui fixed bottom-3 left-3 z-50 max-w-[calc(15rem-1.5rem)] text-xs">
      {open && status.findings.length > 0 && (
        <ul
          aria-label="Scan findings"
          className="absolute bottom-full left-0 mb-2 max-h-80 w-96 overflow-y-auto rounded-md border border-gray-200 bg-white p-2 text-gray-800 shadow-lg"
        >
          {status.findings.map((f) => (
            <li key={`${f.code}${f.file}${f.message}`} className="border-b border-gray-100 py-1.5 last:border-0">
              <div className="font-mono text-[10px] text-gray-500">
                <span className={f.severity === 'error' ? 'text-red-600' : 'text-amber-600'}>{f.code}</span> · {f.file}
              </div>
              <div>{f.message}</div>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={status.error ?? 'Project scan (runs on file change)'}
        className={`rounded-full px-3 py-1 font-medium shadow ${tone}`}
      >
        {label}
      </button>
    </div>
  )
}
