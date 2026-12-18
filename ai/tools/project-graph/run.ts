import { atelierDir } from '../layout'
import path from 'node:path'
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { scanProject } from './scan'
import { impactReport } from './impact'
import type { ProjectGraph, ScanReport } from './types'
import { hash, readSources, sourceFingerprint } from './source'

export async function readJson<T>(file: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(file, 'utf8')) as T }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
}

/** Atomic replace, and no write on no-op (important for watch feedback loops). */
export async function writeJson(file: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value, null, 2) + '\n'
  try { if (await readFile(file, 'utf8') === text) return } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try { await writeFile(temporary, text); await rename(temporary, file) }
  finally { await unlink(temporary).catch(() => {}) }
}

export async function runProjectScan(options: { rootDir?: string; skipPreviews?: boolean; skipInitDrift?: boolean; inspect?: Parameters<typeof scanProject>[2]; check?: boolean; review?: boolean; reviewModel?: string } = {}) {
  const root = path.resolve(options.rootDir ?? process.cwd())
  const graphPath = path.join(atelierDir(root), 'generated/graph.json')
  const previous = await readJson<ProjectGraph>(graphPath)
  const graph = scanProject(root, options.skipPreviews, options.inspect)
  const report = impactReport(graph, previous)
  const init = options.skipInitDrift ? undefined : await initDrift(root)
  if (init) {
    report.init = init
    if (init.stale) report.findings.push({ code: 'stale-init', file: path.relative(root, path.join(atelierDir(root), 'generated/init.json')).split(path.sep).join('/'), severity: 'info', message: `Source changed since atelier init (${init.changedFiles.length} file(s): ${init.changedFiles.slice(0, 5).join(', ')}${init.changedFiles.length > 5 ? ', …' : ''}). Run atelier init to refresh generated previews.` })
  }
  const { coverageFindings } = await import('./coverage')
  report.findings.push(...await coverageFindings(root, graph))
  if (options.review) {
    const { reviewAffectedStates } = await import('./review')
    report.findings.push(...await reviewAffectedStates(root, graph, { write: !options.check, model: options.reviewModel }))
  }
  if (!options.check) {
    if (sourceFingerprint(readSources(root, options.skipPreviews), graph.extractorVersion) !== graph.fingerprint) throw new Error('Source changed during scan. Retry against the current files; no new baseline was written.')
    await writeJson(graphPath, graph)
    await writeJson(path.join(atelierDir(root), 'generated/report.json'), report)
    await writeJson(path.join(atelierDir(root), 'generated/features.json'), graph.features.map(feature => ({ ...feature, frames: graph.usages.filter(use => use.feature === feature.slug) })))
  }
  return { graph, report, drift: !previous || previous.fingerprint !== graph.fingerprint }
}

/** Compare the sources (without previews) with the ones `atelier init` discovered from. */
async function initDrift(root: string): Promise<ScanReport['init']> {
  const init = await readJson<{ inputFiles?: Record<string, string>; generator?: { version: string; sourceHash: string } }>(path.join(atelierDir(root), 'generated/init.json')).catch(() => undefined)
  if (!init?.inputFiles) return undefined
  const current = Object.fromEntries(Object.entries(readSources(root, true)).map(([file, text]) => [file, hash(text)]))
  const changedFiles = [...new Set([...Object.keys(current), ...Object.keys(init.inputFiles)])].filter(file => current[file] !== init.inputFiles![file]).sort()
  return { stale: changedFiles.length > 0, changedFiles, ...(init.generator ? { generator: init.generator } : {}) }
}
