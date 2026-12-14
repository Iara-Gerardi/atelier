import path from 'node:path'
import type { Plugin, ViteDevServer } from 'vite'
import { isScanInput, posix } from './source'
import type { Finding, ScanReport } from './types'

export interface ScanStatus {
  state: 'idle' | 'running' | 'ok' | 'failed'
  finishedAt?: string
  /** Error and warning findings; info findings stay in .atelier/generated/report.json. */
  findings: Finding[]
  recheck?: ScanReport['recheck']
  error?: string
}

const STATUS_EVENT = 'atelier:scan'

/**
 * Keeps the project graph and impact report current while the preview runs.
 * Every relevant file change (frames, scenes, variants, components, mocks,
 * feature contracts) triggers a debounced scan that writes `.atelier/generated/*`, logs new problems to the
 * terminal and pushes them to the workbench UI. It never edits sources.
 */
export function scanOnChangePlugin(root: string, enabled: boolean): Plugin {
  let status: ScanStatus = { state: 'idle', findings: [] }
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
      const findings = report.findings.filter(finding => finding.severity !== 'info')
      const keys = new Set(findings.map(f => `${f.code}|${f.file}|${f.message}`))
      const added = findings.filter(f => !lastKeys.has(`${f.code}|${f.file}|${f.message}`))
      const resolved = [...lastKeys].filter(key => !keys.has(key)).length
      lastKeys = keys
      for (const finding of added) server.config.logger.warn(`[atelier] ${finding.severity} ${finding.code} ${finding.file}: ${finding.message}`)
      if (resolved) server.config.logger.info(`[atelier] ${resolved} finding(s) resolved`)
      publish(server, { state: 'ok', finishedAt: new Date().toISOString(), findings, recheck: report.recheck })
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
