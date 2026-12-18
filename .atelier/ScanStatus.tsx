import { useEffect, useState } from 'react'
import { scanLabel, type SeverityCounts } from './scanLabel'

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
  counts?: SeverityCounts
  init?: { stale: boolean; changedFiles: string[] }
  error?: string
}

function countsOf(status: Status): SeverityCounts {
  if (status.counts) return status.counts
  const count = (severity: Finding['severity']) => status.findings.filter((f) => f.severity === severity).length
  return { errors: count('error'), warnings: count('warning'), info: count('info') }
}

function FindingItem({ finding }: { finding: Finding }) {
  const tone = finding.severity === 'error' ? 'text-red-600' : finding.severity === 'warning' ? 'text-amber-600' : 'text-gray-500'
  return (
    <li className="border-b border-gray-100 py-1.5 last:border-0">
      <div className="font-mono text-[10px] text-gray-500">
        <span className={tone}>{finding.code}</span> · {finding.file}
      </div>
      <div>{finding.message}</div>
    </li>
  )
}

/**
 * Live result of the project scan the dev server runs on every relevant file
 * change (see `ai/tools/project-graph/scan-plugin.ts`). Shows errors and
 * warnings (broken scene references, mock contract mismatches, invalid
 * variants) and, collapsed, the info notes (A20).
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
  const counts = countsOf(status)
  const stale = Boolean(status.init?.stale)
  const label = scanLabel(status.state, counts, { stale })
  const problems = status.findings.filter((f) => f.severity !== 'info')
  const notes = status.findings.filter((f) => f.severity === 'info')
  const tone = counts.errors || status.state === 'failed'
    ? 'bg-red-600 text-white'
    : counts.warnings ? 'bg-amber-400 text-gray-900' : 'bg-gray-700 text-gray-100'

  return (
    <div className="atelier-ui fixed bottom-3 left-3 z-50 max-w-[calc(15rem-1.5rem)] text-xs">
      {open && (status.findings.length > 0 || stale) && (
        <div
          aria-label="Scan findings"
          role="region"
          className="absolute bottom-full left-0 mb-2 max-h-80 w-96 overflow-y-auto rounded-md border border-gray-200 bg-white p-2 text-gray-800 shadow-lg"
        >
          {stale && (
            <p className="mb-1 border-b border-gray-100 pb-1.5 text-amber-700">
              Generated previews are stale: {status.init!.changedFiles.length} source file(s) changed since <code>atelier init</code>. Run <code>npx atelier init</code> to refresh them.
            </p>
          )}
          {problems.length > 0 && <ul>{problems.map((f) => <FindingItem key={`${f.code}${f.file}${f.message}`} finding={f} />)}</ul>}
          {notes.length > 0 && (
            <details open={problems.length === 0}>
              <summary className="cursor-pointer py-1 font-medium text-gray-600">
                {counts.info} note{counts.info === 1 ? '' : 's'}{counts.info > notes.length ? ` (first ${notes.length} shown; all in atelier/generated/report.json)` : ''}
              </summary>
              <ul>{notes.map((f) => <FindingItem key={`${f.code}${f.file}${f.message}`} finding={f} />)}</ul>
            </details>
          )}
        </div>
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
