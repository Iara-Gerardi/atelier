import path from 'node:path'
import type { Plugin, ViteDevServer } from 'vite'
import { isScanInput, posix } from './source'
import type { Finding, ScanReport } from './types'

export interface ScanStatus {
  state: 'idle' | 'running' | 'ok' | 'failed'
  finishedAt?: string
  /**
   * Findings of every severity, errors first. Info findings ("notes") are
   * capped at MAX_NOTES in the payload; `counts` always has the full totals
   * and atelier/generated/report.json the full list.
   */
  findings: Finding[]
  counts: { errors: number; warnings: number; info: number }
  /** Generated previews are older than the sources `atelier init` read. */
  init?: { stale: boolean; changedFiles: string[] }
  recheck?: ScanReport['recheck']
  error?: string
}

const STATUS_EVENT = 'atelier:scan'
const MAX_NOTES = 500
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const

/**
 * Keeps the project graph and impact report current while the preview runs.
 * Every relevant file change (frames, scenes, variants, components, mocks,
 * feature contracts) triggers a debounced scan that writes `atelier/generated/*`, logs new problems to the
 * terminal and pushes them to the workbench UI. It never edits sources.
 */
export function scanOnChangePlugin(root: string, enabled: boolean): Plugin {
  let status: ScanStatus = { state: 'idle', findings: [], counts: { errors: 0, warnings: 0, info: 0 } }
  let running = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastKeys = new Set<string>()

  const publish = (server: ViteDevServer, next: ScanStatus) => {
    status = next
    server.ws.send({ type: 'custom', event: STATUS_EVENT, data: status })
  }

  const scan = async (server: ViteDevServer) => {
    if (running) { pending = true; return }
    running = true
    publish(server, { ...status, state: 'running' })
    try {
      const { runProjectScan } = await import('./run')
      const { report } = await runProjectScan({ rootDir: root })
      const problems = report.findings.filter(finding => finding.severity !== 'info')
      const notes = report.findings.filter(finding => finding.severity === 'info')
      const counts = {
        errors: problems.filter(finding => finding.severity === 'error').length,
        warnings: problems.filter(finding => finding.severity === 'warning').length,
        info: notes.length,
      }
      const findings = [...problems, ...notes.slice(0, MAX_NOTES)].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
      // Only errors and warnings are logged to the terminal; notes are shown in the workbench.
      const keys = new Set(problems.map(f => `${f.code}|${f.file}|${f.message}`))
      const added = problems.filter(f => !lastKeys.has(`${f.code}|${f.file}|${f.message}`))
      const resolved = [...lastKeys].filter(key => !keys.has(key)).length
      lastKeys = keys
      for (const finding of added) server.config.logger.warn(`[atelier] ${finding.severity} ${finding.code} ${finding.file}: ${finding.message}`)
      if (resolved) server.config.logger.info(`[atelier] ${resolved} finding(s) resolved`)
      publish(server, { state: 'ok', finishedAt: new Date().toISOString(), findings, counts, recheck: report.recheck, ...(report.init ? { init: { stale: report.init.stale, changedFiles: report.init.changedFiles.slice(0, 20) } } : {}) })
    } catch (error) {
      const message = String(error)
      // A file changed mid-scan: the next debounced run picks it up.
      if (!message.includes('Source changed during scan')) server.config.logger.error(`[atelier] scan failed: ${message}`)
      publish(server, { ...status, state: 'failed', error: message })
      pending = true
    } finally {
      running = false
      if (pending) { pending = false; schedule(server) }
    }
  }

  const schedule = (server: ViteDevServer) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void scan(server), 400)
  }

  return {
    name: 'atelier-scan-on-change',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/atelier-scan', (_req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ enabled, ...status }))
      })
      if (!enabled) return
      const onChange = (absolute: string) => {
        const file = posix(path.relative(root, absolute))
        if (!file.startsWith('../') && isScanInput(file)) schedule(server)
      }
      // Feature contracts are not part of the module graph, so Vite does not watch them by default.
      server.watcher.add(path.join(root, 'features'))
      server.watcher.on('add', onChange)
      server.watcher.on('change', onChange)
      server.watcher.on('unlink', onChange)
      server.httpServer?.once('listening', () => schedule(server))
      if (!server.httpServer) schedule(server)
    },
  }
}
