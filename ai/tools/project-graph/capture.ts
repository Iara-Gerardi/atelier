import { atelierDir } from '../layout'
import path from 'node:path'
import type { Browser, Frame } from 'playwright'
import { launchChromium } from '../browser'
// The runtime's own classification, so receipts agree with the live frame and the overview.
import { isProblem, type OutcomeKind } from '../../../.atelier/runtime/diagnose'
import { scanProject } from './scan'
import { dependencyFingerprint } from './impact'
import { hash } from './source'
import { writeJson } from './run'
import { coveragePlanSchema, type BranchHits, type CoveragePlan, type CoverageReceipt } from './coverage'
import type { ProjectGraph } from './types'

type Recorder = { hits: BranchHits; sources: Record<string, string> }
type FrameDiagnosis = { kind: string; detail: string; evidence: string[]; settled: boolean }


async function hits(frame: Frame): Promise<BranchHits> {
  return frame.evaluate(() => JSON.parse(JSON.stringify((globalThis as unknown as { __ATELIER_BRANCH_COVERAGE__?: Recorder }).__ATELIER_BRANCH_COVERAGE__?.hits ?? {})))
}

/** The frame document's diagnosis, once settled (or the last one after `timeoutMs`). */
async function settledDiagnosis(frame: Frame, timeoutMs: number): Promise<FrameDiagnosis> {
  const deadline = Date.now() + timeoutMs
  let last: FrameDiagnosis | null = null
  while (Date.now() < deadline) {
    last = await frame.evaluate(() => (window as unknown as { __atelier?: { diagnosis(): FrameDiagnosis } }).__atelier?.diagnosis() ?? null).catch(() => null)
    if (last?.settled) return last
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return last ?? { kind: 'timeout', detail: `The frame document did not report within ${timeoutMs} ms`, evidence: [], settled: false }
}

/**
 * Execute one coverage plan in the workbench. The frame runs in its own frame
 * document with the runtime's guards (network mocks, blocked unmocked
 * requests, storage, navigation), and a browser-level route policy also
 * aborts every request that leaves the preview origin. Steps are scoped to
 * the frame document's body, so portals and dialogs are reachable. The
 * receipt fails when the frame's outcome is a problem (render error caught by
 * the boundary, request storm, blocked network, failed scenario, timeout…).
 */
export async function captureFrame(browser: Browser, url: string, graph: ProjectGraph, rawPlan: CoveragePlan): Promise<CoverageReceipt> {
  const plan = coveragePlanSchema.parse(rawPlan)
  const frame = graph.frames.find(frame => frame.name === plan.frame)
  if (!frame || !frame.states.includes(plan.state)) throw new Error(`Unknown frame/state ${plan.frame}/${plan.state}`)
  const variants = Object.fromEntries(frame.variants.map(axis => [axis, graph.variants[axis].default]))
  for (const [axis, value] of Object.entries(plan.variants)) {
    if (!frame.variants.includes(axis) || !graph.variants[axis]?.values.includes(value)) throw new Error(`Invalid variant ${axis}=${value} for ${frame.name}`)
    variants[axis] = value
  }
  const canonicalPlan = { ...plan, variants: Object.fromEntries(Object.entries(variants).sort(([a], [b]) => a.localeCompare(b))) }
  const receipt: CoverageReceipt = {
    schemaVersion: 2, id: hash(JSON.stringify(canonicalPlan)).slice(0, 24), frame: frame.name, frameId: frame.id,
    state: plan.state, variants: canonicalPlan.variants, fingerprint: dependencyFingerprint(graph, frame.id),
    servedFingerprint: graph.fingerprint, loadedSources: {},
    capturedAt: new Date().toISOString(), plan: canonicalPlan, status: 'executed', assertions: 0, errors: [], hits: {}, checkpoints: [],
  }
  const origin = new URL(url).origin
  // New context per execution prevents module-level mocks and pending work leaking between states.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  try {
    // Backstop for the in-frame network guard: nothing leaves the preview server.
    await context.route('**/*', route => {
      const target = route.request().url()
      if (target.startsWith(origin + '/') || target.startsWith('data:') || target.startsWith('blob:')) return route.continue()
      receipt.errors.push(`Blocked a request outside the preview: ${route.request().method()} ${target}`)
      return route.abort('blockedbyclient')
    })
    // Runs in every document, including the frame document the recorder registers sources in.
    await context.addInitScript(() => {
      const recorder = {
        hits: {} as Record<string, Record<string, number>>,
        sources: {} as Record<string, string>,
        register(file: string, digest: string) { this.sources[file] = digest },
        hit(id: string, value: unknown, kind: string) {
          const outcome = kind === 'case' ? 'entered' : kind === 'nullish' ? value == null ? 'nullish' : 'present' : String(Boolean(value))
          const outcomes = this.hits[id] ?? (this.hits[id] = {})
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
        },
      }
      ;(globalThis as unknown as { __ATELIER_BRANCH_COVERAGE__: typeof recorder }).__ATELIER_BRANCH_COVERAGE__ = recorder
    })
    const page = await context.newPage()
    page.on('pageerror', error => receipt.errors.push(error.message))
    const target = new URL('/.atelier/index.html', url)
    target.searchParams.set('frame', frame.name)
    target.searchParams.set('state', plan.state)
    target.searchParams.set('v', Object.entries(variants).map(([key, value]) => `${key}:${value}`).join(','))
    await page.goto(target.toString(), { waitUntil: 'load', timeout: 30000 })
    const host = page.locator('iframe[data-atelier-frame-host]')
    await host.waitFor({ state: 'attached', timeout: 30000 })
    const rendered = await host.getAttribute('data-atelier-frame')
    const state = await host.getAttribute('data-atelier-state')
    if (rendered !== frame.name || state !== plan.state) throw new Error(`Preview selected ${rendered}/${state}, expected ${frame.name}/${plan.state}`)
    const document = await (await host.elementHandle())!.contentFrame()
    if (!document) throw new Error('The frame document did not load.')
    const body = page.frameLocator('iframe[data-atelier-frame-host]').locator('body')
    await settledDiagnosis(document, 20000)
    if (plan.settleMs) await page.waitForTimeout(plan.settleMs)
    receipt.checkpoints.push({ step: 'initial', hits: await hits(document) })
    for (let index = 0; index < plan.steps.length; index++) {
      const step = plan.steps[index]
      if (step.action === 'wait') await page.waitForTimeout(step.ms)
      else {
        const locator = body.locator(step.selector).first()
        if (step.action === 'click') await locator.click({ timeout: 5000 })
        if (step.action === 'fill') await locator.fill(step.value, { timeout: 5000 })
        if (step.action === 'assert-visible') { await locator.waitFor({ state: 'visible', timeout: 5000 }); receipt.assertions++ }
        if (step.action === 'assert-text') {
          await locator.waitFor({ state: 'visible', timeout: 5000 })
          const deadline = Date.now() + 5000
          while (!(await locator.innerText()).includes(step.text) && Date.now() < deadline) await page.waitForTimeout(25)
          if (!(await locator.innerText()).includes(step.text)) throw new Error(`Expected ${step.selector} to contain ${JSON.stringify(step.text)}`)
          receipt.assertions++
        }
      }
      receipt.checkpoints.push({ step: `${index + 1}:${step.action}`, hits: await hits(document) })
    }
    const outcome = await settledDiagnosis(document, 10000)
    receipt.outcome = { kind: outcome.kind, detail: outcome.detail, evidence: outcome.evidence }
    if (isProblem(outcome.kind as OutcomeKind)) receipt.errors.push(`Frame outcome ${outcome.kind}: ${outcome.detail}`)
    else if (!outcome.settled) receipt.errors.push(`Frame did not settle: ${outcome.detail}`)
    receipt.hits = await hits(document)
    receipt.loadedSources = await document.evaluate(() => (globalThis as unknown as { __ATELIER_BRANCH_COVERAGE__?: Recorder }).__ATELIER_BRANCH_COVERAGE__?.sources ?? {})
    if (!receipt.loadedSources[frame.file]) throw new Error('The selected frame did not register instrumented source provenance.')
    for (const [file, digest] of Object.entries(receipt.loadedSources)) {
      if (graph.files[file] !== digest) throw new Error(`Served module ${file} differs from the scanned source. Re-run against the matching preview.`)
    }
    if (receipt.assertions > 0) receipt.status = 'asserted'
  } catch (error) { receipt.errors.push(String(error)) }
  finally { await context.close() }
  if (receipt.errors.length) receipt.status = 'failed'
  return receipt
}

export async function runFrameCoverage(options: { rootDir?: string; url: string; plans: CoveragePlan[]; graph?: ProjectGraph }): Promise<CoverageReceipt[]> {
  const root = path.resolve(options.rootDir ?? process.cwd())
  const graph = options.graph ?? scanProject(root)
  async function checkServer() {
    const response = await fetch(new URL('/api/atelier-coverage', options.url))
    if (!response.ok) throw new Error('Cannot read instrumented preview provenance.')
    const provenance = await response.json() as { enabled?: boolean; version?: number; fingerprint?: string }
    if (!provenance.enabled || provenance.version !== 2) throw new Error('Coverage instrumentation is disabled or outdated. Start preview with ATELIER_COVERAGE=1, or omit --url to start an isolated instrumented server.')
    if (provenance.fingerprint !== graph.fingerprint) throw new Error('Instrumented preview source does not match the scanned project. Use the matching checkout and retry.')
  }
  await checkServer()
  const browser = await launchChromium('Frame coverage')
  const receipts: CoverageReceipt[] = []
  try {
    for (const plan of options.plans) {
      const receipt = await captureFrame(browser, options.url, graph, plan)
      receipts.push(receipt)
    }
  } finally { await browser.close() }
  await checkServer()
  const current = scanProject(root)
  for (const receipt of receipts) {
    if (dependencyFingerprint(current, receipt.frameId) !== receipt.fingerprint) {
      receipt.status = 'failed'
      receipt.errors.push('Dependencies changed during capture. Re-run against the current source.')
    }
    await writeJson(path.join(atelierDir(root), 'coverage', `${receipt.id}.json`), receipt)
  }
  return receipts
}
