import { useState } from 'react'
import type {
  LabCommitResult,
  LabControl,
  LabDiffResult,
  LabExperiment,
  LabKind,
  LabPreset,
  LabSession,
  LabValues,
} from '../ai/tools/lab/schema'

interface LabPanelProps {
  session: LabSession | null
  loading: boolean
  values: LabValues
  experiments: LabExperiment[]
  compareOriginal: boolean
  selectedControlId: string | null
  onChange: (id: string, value: string | number | boolean) => void
  onApplyValues: (nextValues: LabValues) => void
  onToggleCompare: () => void
  onHover: (id: string | null) => void
  onSelect: (id: string) => void
  onRefresh: () => void
  onDismantled: () => void
}

const KIND_BADGE: Record<LabKind, string> = {
  style: 'bg-sky-50 text-sky-700 border-sky-200',
  prop: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  copy: 'bg-amber-50 text-amber-700 border-amber-200',
  knob: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  layout: 'bg-purple-50 text-purple-700 border-purple-200',
}

const KIND_LABEL: Record<LabKind, string> = {
  style: 'Style',
  prop: 'Prop',
  copy: 'Copy',
  knob: 'Knob',
  layout: 'Layout',
}

type FilterKind = 'all' | LabKind

export default function LabPanel({
  session,
  loading,
  values,
  experiments,
  compareOriginal,
  selectedControlId,
  onChange,
  onApplyValues,
  onToggleCompare,
  onHover,
  onSelect,
  onRefresh,
  onDismantled,
}: LabPanelProps) {
  const [filter, setFilter] = useState<FilterKind>('all')
  const [labName, setLabName] = useState('')
  const [diffResult, setDiffResult] = useState<LabDiffResult | null>(null)
  const [commitResult, setCommitResult] = useState<LabCommitResult | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const changedControls = (session?.controls ?? []).filter((control) => {
    const val = values[control.id]
    return val !== undefined && val !== control.default
  })

  const filteredControls = (session?.controls ?? []).filter(
    (control) => filter === 'all' || control.kind === filter,
  )

  function applyPreset(preset: LabPreset) {
    onApplyValues({ ...values, ...preset.values })
    setStatusMessage(`Loaded experiment "${preset.name}" in throwaway lab`)
    setDiffResult(null)
  }

  function loadExperiment(exp: LabExperiment) {
    onApplyValues(exp.values)
    setStatusMessage(`Loaded stored lab "${exp.name}"`)
    setDiffResult(null)
  }

  async function handleStoreLab() {
    if (!session || changedControls.length === 0) return
    setBusy(true)
    setStatusMessage(null)
    try {
      const name =
        labName.trim() ||
        `${session.frame} (${changedControls.length} tweak${changedControls.length > 1 ? 's' : ''})`
      const res = await fetch('/api/lab/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          frame: session.frame,
          state: session.state,
          variants: session.variants,
          values,
          sourceFingerprint: session.sourceFingerprint,
        }),
      })
      const body = (await res.json()) as { experiment?: LabExperiment; error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Failed to save lab')
      setLabName('')
      setStatusMessage(`Stored throwaway lab "${body.experiment?.name}"`)
      onRefresh()
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handlePreviewDiff() {
    if (!session || changedControls.length === 0) return
    if (diffResult) {
      setDiffResult(null)
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/lab/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frame: session.frame,
          controls: session.controls,
          values,
        }),
      })
      const body = (await res.json()) as LabDiffResult & { error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Diff preview failed')
      setDiffResult(body)
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCommit() {
    if (!session || changedControls.length === 0) return
    setBusy(true)
    setStatusMessage(null)
    try {
      const res = await fetch('/api/lab/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frame: session.frame,
          controls: session.controls,
          values,
        }),
      })
      const body = (await res.json()) as LabCommitResult & { error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Commit failed')
      setCommitResult(body)
      setDiffResult(null)
      onApplyValues({})
      setStatusMessage(`Updated ${body.filesChanged.length} file(s) (${body.appliedCount} edit(s))`)
      onRefresh()
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleUndoCommit() {
    if (!commitResult) return
    setBusy(true)
    try {
      const res = await fetch('/api/lab/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshotId: commitResult.snapshotId }),
      })
      const body = (await res.json()) as { restoredFiles?: string[]; error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Revert failed')
      setStatusMessage(`Restored ${body.restoredFiles?.join(', ')}`)
      setCommitResult(null)
      onRefresh()
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleDismantle(experimentId?: string) {
    if (!session) return
    setBusy(true)
    try {
      const res = await fetch('/api/lab/dismantle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          experimentId ? { frame: session.frame, experimentId } : { frame: session.frame },
        ),
      })
      const body = (await res.json()) as {
        removedExperiments?: number
        clearedCacheFiles?: number
        error?: string
      }
      if (!res.ok) throw new Error(body.error ?? 'Dismantle failed')
      setDiffResult(null)
      if (!experimentId) {
        onDismantled()
        setStatusMessage(
          `Dismantled throwaway lab (${body.removedExperiments ?? 0} stored, ${body.clearedCacheFiles ?? 0} cache)`,
        )
      } else {
        setStatusMessage('Dismantled stored lab experiment')
        onRefresh()
      }
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function renderWidget(control: LabControl) {
    const value = values[control.id] ?? control.default
    if (control.widget === 'color') {
      return (
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="color"
            aria-label={control.label}
            value={String(value)}
            onChange={(event) => onChange(control.id, event.target.value)}
            className="h-7 w-10 cursor-pointer rounded border border-gray-200 bg-white"
          />
          <input
            type="text"
            aria-label={`${control.label} hex`}
            value={String(value)}
            onChange={(event) => onChange(control.id, event.target.value)}
            className="w-24 rounded border border-gray-200 px-2 py-1 font-mono text-[11px] text-gray-700"
          />
        </label>
      )
    }
    if (control.widget === 'slider' && 'min' in control.args) {
      return (
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="range"
            aria-label={control.label}
            min={control.args.min}
            max={control.args.max}
            step={control.args.step}
            value={Number(value)}
            onChange={(event) => onChange(control.id, Number(event.target.value))}
            className="w-full"
          />
          <span className="w-12 shrink-0 text-right font-mono">
            {Number(value)}
            {control.args.unit}
          </span>
        </label>
      )
    }
    if (control.widget === 'number' && 'min' in control.args) {
      return (
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="number"
            aria-label={control.label}
            min={control.args.min}
            max={control.args.max}
            step={control.args.step}
            value={Number(value)}
            onChange={(event) => onChange(control.id, Number(event.target.value))}
            className="w-24 rounded border border-gray-200 px-2 py-1 font-mono text-xs text-gray-800"
          />
          <span className="text-[11px] text-gray-400">
            Code constant (applies on commit)
          </span>
        </label>
      )
    }
    if (control.widget === 'text') {
      return (
        <input
          type="text"
          aria-label={control.label}
          value={String(value)}
          onChange={(event) => onChange(control.id, event.target.value)}
          className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 focus:border-indigo-400 focus:outline-none"
        />
      )
    }
    if (control.widget === 'segmented' && 'options' in control.args) {
      return (
        <div className="flex flex-wrap gap-1">
          {control.args.options.map((option) => {
            const selected = String(value) === option.value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() =>
                  onChange(
                    control.id,
                    control.axis === 'type.weight' ? Number(option.value) : option.value,
                  )
                }
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  selected
                    ? 'bg-indigo-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      )
    }
    return null
  }

  return (
    <aside
      data-lab-panel="true"
      className="flex w-96 shrink-0 flex-col overflow-hidden border-l border-gray-200 bg-white"
    >
      {/* Header */}
      <div className="border-b border-gray-100 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
              Lab Mode
            </span>
            {session && (
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">
                {session.interpreter === 'jev'
                  ? session.cached
                    ? 'Jev · cached'
                    : 'Jev AI'
                  : 'AST Heuristic'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onToggleCompare}
            aria-pressed={compareOriginal}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              compareOriginal
                ? 'bg-amber-100 text-amber-800'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            {compareOriginal ? 'Showing Original' : 'Compare Original'}
          </button>
        </div>
        <p className="mt-1 text-sm font-medium text-gray-800">
          {session ? `${session.frame} · ${session.state}` : 'Inspecting frame…'}
        </p>
        <p className="mt-0.5 text-xs text-gray-500">
          Predicted high-leverage edits from code + live render. Experiment safely, store UI labs, apply to code, or dismantle.
        </p>
      </div>

      {/* Quick Mind-Reader Presets & Filters */}
      {session && (
        <div className="border-b border-gray-100 px-4 py-2.5">
          {session.presets.length > 0 && (
            <div className="mb-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                Mind-reader experiments
              </p>
              <div className="flex flex-wrap gap-1.5">
                {session.presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => applyPreset(preset)}
                    className="rounded-md border border-indigo-100 bg-indigo-50/70 px-2 py-1 text-[11px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1">
            {(['all', 'style', 'prop', 'copy', 'knob', 'layout'] as FilterKind[]).map((kind) => {
              const count =
                kind === 'all'
                  ? session.controls.length
                  : session.controls.filter((c) => c.kind === kind).length
              if (kind !== 'all' && count === 0) return null
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setFilter(kind)}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    filter === kind
                      ? 'bg-gray-900 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {kind === 'all' ? 'All' : KIND_LABEL[kind]} ({count})
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Scrollable controls & stored labs */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {loading && <p className="px-1 py-2 text-xs text-gray-400">Interpreting code & canvas…</p>}

        {!loading && session && filteredControls.length === 0 && (
          <p className="px-1 py-2 text-xs text-gray-500">
            No editable candidates matched this filter.
          </p>
        )}

        <div className="flex flex-col gap-2">
          {filteredControls.map((control) => {
            const value = values[control.id] ?? control.default
            const modified = value !== control.default
            const active = selectedControlId === control.id
            return (
              <div
                key={control.id}
                data-lab-control={control.id}
                onMouseEnter={() => onHover(control.id)}
                onMouseLeave={() => onHover(null)}
                onClick={() => onSelect(control.id)}
                className={`rounded-lg border px-3 py-2 transition-colors ${
                  active
                    ? 'border-indigo-300 bg-indigo-50/40'
                    : modified
                      ? 'border-amber-200 bg-amber-50/30'
                      : 'border-gray-200 bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0 text-[10px] font-medium ${KIND_BADGE[control.kind]}`}
                      >
                        {KIND_LABEL[control.kind]}
                      </span>
                      <p className="text-sm font-medium text-gray-800">{control.label}</p>
                    </div>
                    <p className="mt-0.5 text-[11px] text-gray-500">{control.why}</p>
                  </div>
                  {modified && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onChange(control.id, control.default)
                      }}
                      className="text-[10px] font-medium text-gray-400 hover:text-gray-700"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="mt-2" onClick={(event) => event.stopPropagation()}>
                  {renderWidget(control)}
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[10px] text-gray-400">
                  <span className="truncate font-mono">{control.sources[0]}</span>
                  <span>
                    {control.jevProbability !== null
                      ? `jev ${Math.round(control.jevProbability * 100)}%`
                      : `score ${Math.round(control.score * 100)}`}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        {/* Stored Throwaway Labs */}
        {experiments.length > 0 && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <p className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              Stored throwaway labs ({experiments.length})
            </p>
            <div className="flex flex-col gap-1.5">
              {experiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => loadExperiment(exp)}
                    className="truncate text-left font-medium text-gray-700 hover:text-indigo-600"
                  >
                    {exp.name}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDismantle(exp.id)}
                    className="shrink-0 text-[11px] text-red-500 hover:text-red-700"
                  >
                    Dismantle
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Rejected / hidden */}
        {session && session.rejected.length > 0 && (
          <details className="mt-4 border-t border-gray-100 px-1 pt-3 text-xs text-gray-500">
            <summary className="cursor-pointer font-medium text-gray-600">
              Filtered out ({session.rejected.length})
            </summary>
            <ul className="mt-2 space-y-1">
              {session.rejected.map((item) => (
                <li key={item.id}>
                  <span className="text-gray-700">{item.label}</span>
                  <span className="text-gray-400"> — {item.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {/* Diff preview drawer */}
      {diffResult && (
        <div className="max-h-48 overflow-y-auto border-t border-gray-200 bg-gray-950 p-3 font-mono text-[11px] text-gray-200">
          <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-gray-400">
            <span>Code diff preview ({diffResult.changes})</span>
            <button
              type="button"
              onClick={() => setDiffResult(null)}
              className="text-gray-400 hover:text-white"
            >
              Close
            </button>
          </div>
          {diffResult.files.length === 0 ? (
            <p className="text-gray-400">No source changes pending.</p>
          ) : (
            diffResult.files.map((file) => (
              <div key={file.file} className="mb-2">
                <p className="text-indigo-300">{file.file}</p>
                {file.before && (
                  <pre className="whitespace-pre-wrap text-rose-300">
                    {file.before
                      .split('\n')
                      .map((line) => `- ${line}`)
                      .join('\n')}
                  </pre>
                )}
                {file.after && (
                  <pre className="whitespace-pre-wrap text-emerald-300">
                    {file.after
                      .split('\n')
                      .map((line) => `+ ${line}`)
                      .join('\n')}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Footer lifecycle bar */}
      <div className="border-t border-gray-200 bg-gray-50 px-3 py-2.5">
        {statusMessage && (
          <div className="mb-2 flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-[11px] text-gray-700 shadow-xs">
            <span className="truncate">{statusMessage}</span>
            {commitResult && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndoCommit()}
                className="ml-2 shrink-0 font-semibold text-indigo-600 hover:text-indigo-800"
              >
                Undo
              </button>
            )}
          </div>
        )}

        <div className="mb-2 flex gap-1.5">
          <input
            type="text"
            value={labName}
            onChange={(event) => setLabName(event.target.value)}
            placeholder="Experiment name (throwaway)…"
            className="flex-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-800 focus:border-indigo-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={busy || changedControls.length === 0}
            onClick={() => void handleStoreLab()}
            className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Store Lab
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy || changedControls.length === 0}
            onClick={() => void handlePreviewDiff()}
            className="rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {diffResult ? 'Hide Diff' : 'Diff'}
          </button>
          <button
            type="button"
            disabled={busy || changedControls.length === 0}
            onClick={() => void handleCommit()}
            className="flex-1 rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Apply to Code ({changedControls.length})
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDismantle()}
            title="Clear throwaway edits and remove stored throwaway labs for this frame"
            className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Dismantle
          </button>
        </div>
      </div>
    </aside>
  )
}
