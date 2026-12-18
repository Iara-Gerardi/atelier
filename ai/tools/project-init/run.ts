import { decisionEngine, type DecisionEngine } from './decisions'
import { writePreviews } from './previews'
import { analyzeFile, type FileAnalysis } from './analysis'
import { atelierDir } from '../layout'
import path from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { ensureApiKeyPresent, hasAiConsent, resolveAiConfig } from '../provider'
import { readJson, runProjectScan, writeJson } from '../project-graph/run'
import type { ProjectGraph } from '../project-graph/types'
import { EXTRACTOR_VERSION } from '../project-graph/scan'
import { hash, readSources, sourceFingerprint } from '../project-graph/source'
import { collectInitEvidence, nextRoute } from './evidence'
import { discoverAxes, inspectAxes, providersOwnership, type AxisFacts } from './axes'
import { ProjectIndex } from './runtime-deps'
import { defineFrameStates, defineScenes, defineVariants } from './workflows'
import { isGeneratedPreview } from '../project-graph/source'
import { readPath } from '../layout'
import { packageVersion } from '../package'

export const initOutput = 'atelier/generated/init.json'

const lowCostModels: Readonly<Record<string, string>> = {
  gateway: 'openai/gpt-5-mini',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-4-5',
  google: 'gemini-2.5-flash-lite',
}

let generatorHash: string | undefined
/**
 * Version of the code that produced a discovery: the package version plus a
 * hash of the generator sources next to this module (the `ai/tools` sources in
 * a checkout, the compiled chunks when installed). A new Atelier build
 * invalidates cached discovery even when the package version is unchanged.
 */
export function generatorVersion(): { version: string; sourceHash: string } {
  if (!generatorHash) {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const dirs = [here, path.join(here, '../project-graph'), path.join(here, '../state-candidates')].filter(existsSync)
    const parts: string[] = []
    for (const dir of dirs) {
      for (const file of readdirSync(dir).sort()) {
        if (!/\.[cm]?[jt]s$/.test(file) || /\.test\.[jt]s$/.test(file)) continue
        parts.push(file, readFileSync(path.join(dir, file), 'utf8'))
      }
    }
    generatorHash = hash(parts.join('\0')).slice(0, 16)
  }
  return { version: packageVersion(), sourceHash: generatorHash }
}

export type InitResult = {
  previews?: Awaited<ReturnType<typeof writePreviews>>
  decisions: DecisionEngine
  /** Version of Atelier that wrote this discovery; a different one reruns it. */
  generator: { version: string; sourceHash: string }
  /** Source fingerprint (without previews) the discovery was computed from; `atelier scan` reports drift as `init.stale`. */
  inputFingerprint: string
  /** Hash per source file at discovery time, to list what changed since. */
  inputFiles: Record<string, string>
  schemaVersion: 2
  /** Fingerprint of the graph after the previews were written. */
  fingerprint: string
  provider: string | null
  model: string | null
  analysisNotice?: string
  scenes: Awaited<ReturnType<typeof defineScenes>>
  variants: Awaited<ReturnType<typeof defineVariants>>
  states: Awaited<ReturnType<typeof defineFrameStates>>
}

export interface InitOptions {
  rootDir?: string
  model?: string
  /** Never call a model, even when one is configured. */
  staticOnly?: boolean
  /** Explicit consent to send discovery evidence to the configured model (as `atelier setup` does). */
  ai?: boolean
  decisions?: string
  refresh?: boolean
  progress?: (message: string) => void
}

/**
 * Model-assisted discovery is opt-in: it runs only with `--ai`, `--model` or
 * after `atelier setup` (an `ai.config.json` exists), never because an API
 * key happens to be in the environment. Returns the model to use, or a notice.
 */
function modelFor(root: string, options: InitOptions): { provider: string; model: string } | { notice: string } | undefined {
  if (options.staticOnly) return undefined
  if (!options.ai && !options.model && !hasAiConsent(root)) {
    return { notice: 'Local analysis only. Model-assisted discovery is off until you run `npx atelier setup --provider <name>` or pass --ai.' }
  }
  const config = resolveAiConfig(root)
  try {
    ensureApiKeyPresent(config, root)
  } catch {
    return { notice: `No API key for the configured provider (${config.provider} reads ${config.apiKeyEnv}). Running local analysis.` }
  }
  return { provider: config.provider, model: options.model ?? process.env.ATELIER_INIT_MODEL ?? lowCostModels[config.provider] ?? config.model }
}

/** Scan the project (writing graph.json) and analyze every source file for generation. */
export async function scanForDiscovery(root: string) {
  const analyses = new Map<string, FileAnalysis>()
  const facts = new Map<string, AxisFacts>()
  const { graph } = await runProjectScan({
    rootDir: root, skipPreviews: true, skipInitDrift: true,
    inspect(sf, checker, file) {
      if (/\.[cm]?[jt]sx?$/.test(file) && !/^(?:src\/)?\.?atelier\//.test(file)) {
        analyses.set(file, analyzeFile(sf, checker, file))
        const found = inspectAxes(sf, checker, file)
        if (found) facts.set(file, found)
      }
    },
  })
  return { graph, analyses, facts }
}

/** Global axes and navigation/state evidence; screens whose page cannot be previewed are marked blocked. */
export function collectDiscovery(root: string, graph: ProjectGraph, analyses: Map<string, FileAnalysis>, facts: Map<string, AxisFacts>) {
  const index = new ProjectIndex(analyses, new Set())
  const providers = providersOwnership(readPath(root, 'providers.tsx'), isGeneratedPreview)
  const atelier = path.relative(root, atelierDir(root)).split(path.sep).join('/')
  const screens = Object.keys(graph.files).flatMap(file => {
    const route = nextRoute(file)
    return route === undefined ? [] : [{ file, route }]
  })
  const axes = discoverAxes({ root, analyses, facts, index, screens, declared: graph.variants, canWriteProviders: providers !== 'user', atelier })
  const evidence = collectInitEvidence(root, graph, { locales: axes.find(axis => axis.key === 'locale')?.values })
  for (const screen of evidence.screens) {
    const page = analyses.get(screen.file)?.components.find(item => item.exported === 'default')
    if (screen.redirect) continue
    if (!page) { screen.blocked = 'no exported page component'; continue }
    if (page.async) { screen.blocked = 'the page is an async server component'; continue }
    const serverOnly = index.runtime(page).serverOnly
    if (serverOnly) screen.blocked = `it ${serverOnly.reason}`
  }
  return { axes, evidence }
}

/**
 * Keeps scan output out of git (and out of tools that honour .gitignore, such
 * as Tailwind's source detection) without touching files outside the Atelier
 * folder: a nested `<atelier>/.gitignore`. An existing one is left alone.
 * Returns whether it was written.
 */
export async function ensureGitignore(root: string): Promise<boolean> {
  const file = path.join(atelierDir(root), '.gitignore')
  if (existsSync(file)) return false
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, '# Written by atelier init: rebuilt by every scan, preview and coverage run.\ngenerated/\ncoverage/\n')
  return true
}

export async function runAtelierInit(options: InitOptions = {}): Promise<InitResult> {
  const root = path.resolve(options.rootDir ?? process.cwd())
  const output = path.join(atelierDir(root), 'generated/init.json')
  const { graph, analyses, facts } = await scanForDiscovery(root)
  const inputFiles = graph.files
  async function finish(result: InitResult) {
    if (sourceFingerprint(readSources(root, true), graph.extractorVersion) !== graph.fingerprint) {
      throw new Error('Source changed during init. Run atelier init again.')
    }
    const started = performance.now()
    result.previews = await writePreviews(root, result, analyses)
    if (await ensureGitignore(root)) options.progress?.(`Wrote ${path.relative(root, path.join(atelierDir(root), '.gitignore')).split(path.sep).join('/')}: generated/ and coverage/ are rebuilt on every scan and stay out of git.`)
    options.progress?.(`Previews written (${result.previews.files.length} files, ${result.previews.skipped.length} skipped) in ${((performance.now() - started) / 1000).toFixed(1)} s.`)
    // init.json is rewritten next, so the final scan does not compare against the previous one.
    const final = await runProjectScan({ rootDir: root, skipInitDrift: true })
    result.fingerprint = final.graph.fingerprint
    await writeJson(output, result)
    return result
  }
  options.progress?.(`Project graph written (${graph.nodes.length} nodes, ${graph.edges.length} edges).`)

  const chosen = modelFor(root, options)
  const provider = chosen && 'model' in chosen ? chosen.provider : null
  const model = chosen && 'model' in chosen ? chosen.model : null
  const analysisNotice = chosen && 'notice' in chosen ? chosen.notice : undefined
  const generator = generatorVersion()

  const decisions = decisionEngine.parse(model ? options.decisions ?? process.env.ATELIER_DECISIONS ?? 'off' : 'off')
  let cached: InitResult | undefined
  if (!options.refresh) {
    const previous = await readJson<InitResult>(output).catch(error => {
      if (error instanceof SyntaxError) return undefined
      throw error
    })
    if (previous?.schemaVersion === 2 && previous.inputFingerprint === graph.fingerprint
      && previous.generator?.version === generator.version && previous.generator?.sourceHash === generator.sourceHash
      && previous.decisions === decisions && previous.provider === provider && previous.model === model && previous.analysisNotice === analysisNotice
      && previous.previews && previous.scenes && previous.variants && previous.states) {
      cached = previous
    }
    if (cached && [cached.scenes, cached.variants, cached.states].every(workflow => workflow.mode !== 'fallback')) {
      options.progress?.('Reusing discovery for this graph, model and Atelier version. Pass --refresh to run it again.')
      return finish(cached)
    }
  }

  const { axes, evidence } = collectDiscovery(root, graph, analyses, facts)

  const request = model ? { rootDir: root, model, decisions } : undefined
  if (request) {
    options.progress?.(`Sending discovery evidence to ${provider} (${model}): ${evidence.navigation.length} route transitions, ${axes.length} axis candidates and ${evidence.frames.length} frames. It includes route paths, component and symbol names, link text and render conditions from your source, but no file contents.`)
  } else {
    options.progress?.(analysisNotice ?? 'Analyzing scenes, variants and states locally.')
  }
  const [scenes, variants, states] = await Promise.all([
    cached && cached.scenes.mode !== 'fallback' ? cached.scenes : defineScenes(evidence, request),
    cached && cached.variants.mode !== 'fallback' ? cached.variants : defineVariants(evidence, axes, request),
    cached && cached.states.mode !== 'fallback' ? cached.states : defineFrameStates(evidence, request),
  ])
  return finish({ schemaVersion: 2, generator, inputFingerprint: graph.fingerprint, inputFiles, fingerprint: graph.fingerprint,
    decisions, provider, model, analysisNotice, scenes, variants, states })
}
