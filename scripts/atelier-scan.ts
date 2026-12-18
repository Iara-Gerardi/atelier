import path from 'node:path'
import { watch } from 'node:fs'
import { parseArgs } from 'node:util'
import { runProjectScan } from '../ai/tools/project-graph/run'
import { isScanInput } from '../ai/tools/project-graph/source'
import { atelierDir } from '../ai/tools/layout'

async function main() {
  const { values } = parseArgs({ options: {
    root: { type: 'string' }, check: { type: 'boolean' }, ci: { type: 'boolean' }, watch: { type: 'boolean' },
    review: { type: 'boolean' }, 'review-model': { type: 'string' }, json: { type: 'boolean' },
  } })
  if (values.watch && (values.check || values.ci)) throw new Error('--watch cannot be combined with --check or --ci')
  // --ci: read-only and baseline-free. Fails only on error findings, so it works on a fresh checkout.
  const readOnly = Boolean(values.check || values.ci)
  const root = path.resolve(values.root ?? process.env.ATELIER_ROOT ?? process.cwd())
  const generated = path.relative(process.cwd(), path.join(atelierDir(root), 'generated')).replaceAll('\\', '/') || '.'
  let running = false
  let pending = false
  const scan = async () => {
    if (running) { pending = true; return }
    running = true
    try {
      const { graph, report, drift } = await runProjectScan({ rootDir: root, check: readOnly, review: values.review, reviewModel: values['review-model'] })
      if (values.json) console.log(JSON.stringify({ drift, ...report }, null, 2))
      else {
        console.log(`Atelier: ${graph.nodes.length} nodes, ${graph.edges.length} edges, ${graph.features.length} features, ${graph.usages.length} frame usages.`)
        console.log(`${report.changedFiles.length} changed files; recheck ${report.recheck.frames.length} frames, ${report.recheck.scenes.length} scenes, ${report.recheck.mocks.length} mocks.`)
        if (report.init?.stale) console.log(`Generated previews are stale: ${report.init.changedFiles.length} source file(s) changed since atelier init.`)
        for (const finding of report.findings.filter(finding => finding.severity !== 'info')) console.log(`[${finding.severity}] ${finding.code} ${finding.file}: ${finding.message}`)
        if (!readOnly) console.log(`Full graph and evidence: ${generated}/{graph,features,report}.json`)
      }
      const errors = report.findings.some(finding => finding.severity === 'error')
      if (values.ci) process.exitCode = errors ? 1 : 0
      else if (values.check) process.exitCode = drift || errors ? 1 : 0
    } catch (error) {
      if (!values.watch) throw error
      console.error(`Atelier scan failed: ${String(error)}`)
    } finally {
      running = false
      if (pending) { pending = false; void scan() }
    }
  }
  if (values.watch) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const watcher = watch(root, { recursive: true }, (_event, filename) => {
      const file = String(filename ?? '').replaceAll('\\', '/')
      if (!isScanInput(file)) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void scan(), 300)
    })
    const stop = () => { watcher.close(); if (timer) clearTimeout(timer); process.exitCode = 0 }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  }
  await scan()
}

main().catch(error => { console.error(String(error)); process.exitCode = 1 })
