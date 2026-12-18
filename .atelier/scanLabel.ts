/**
 * Label of the scan status pill (A20). Counts every severity: a scan with
 * only info findings is "No errors · N notes", never "Scan clean", so notes
 * (unresolved CSS or image imports, frames without a feature…) stay visible.
 */
export interface SeverityCounts {
  errors: number
  warnings: number
  info: number
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export function scanLabel(state: 'idle' | 'running' | 'ok' | 'failed', counts: SeverityCounts, options: { stale?: boolean } = {}): string {
  const label = baseLabel(state, counts)
  // Generated previews older than the source they were generated from (`atelier init` to refresh).
  return options.stale && state === 'ok' ? `${label} · previews stale` : label
}

function baseLabel(state: 'idle' | 'running' | 'ok' | 'failed', counts: SeverityCounts): string {
  if (state === 'running') return 'Scanning…'
  if (state === 'failed') return 'Scan failed'
  if (state === 'idle') return 'Scan pending'
  const parts: string[] = []
  if (counts.errors) parts.push(plural(counts.errors, 'error'))
  if (counts.warnings) parts.push(plural(counts.warnings, 'warning'))
  if (!parts.length) parts.push('No errors')
  if (counts.info) parts.push(plural(counts.info, 'note'))
  if (parts.length === 1 && !counts.errors && !counts.warnings) return 'No findings'
  return parts.join(' · ')
}
