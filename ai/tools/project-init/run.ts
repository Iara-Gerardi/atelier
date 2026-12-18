import { decisionEngine, type DecisionEngine } from './decisions'
import { writePreviews } from './previews'
import { analyzeFile, type FileAnalysis } from './analysis'
import { atelierDir } from '../layout'
import path from 'node:path'
import { ensureApiKeyPresent, resolveAiConfig } from '../provider'
import { readJson, runProjectScan, writeJson } from '../project-graph/run'
import { readSources, sourceFingerprint } from '../project-graph/source'
import { collectInitEvidence } from './evidence'
import { defineFrameStates, defineScenes, defineVariants } from './workflows'

export const initOutput = 'atelier/generated/init.json'

const lowCostModels: Readonly<Record<string, string>> = {
  gateway: 'openai/gpt-5-mini',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-4-5',
  google: 'gemini-2.5-flash-lite',
}

export type InitResult = {
  previews?: Awaited<ReturnType<typeof writePreviews>>
  decisions: DecisionEngine
  inputFingerprint: string
  schemaVersion: 1
  fingerprint: string
  provider: string | null
  model: string | null
  analysisNotice?: string
  scenes: Awaited<ReturnType<typeof defineScenes>>
  variants: Awaited<ReturnType<typeof defineVariants>>
  states: Awaited<ReturnType<typeof defineFrameStates>>
}

export async function runAtelierInit(options: {
  rootDir?: string
  model?: string
  staticOnly?: boolean
  decisions?: string
  refresh?: boolean
  progress?: (message: string) => void
} = {}): Promise<InitResult> {
  const root = path.resolve(options.rootDir ?? process.cwd())
  const output = path.join(atelierDir(root), 'generated/init.json')
  const analyses = new Map<string, FileAnalysis>()
  const { graph } = await runProjectScan({
    rootDir: root, skipPreviews: true,
    inspect(sf, checker, file) {
      if (/\.[cm]?[jt]sx?$/.test(file) && !/^(?:src\/)?\.?atelier\//.test(file)) analyses.set(file, analyzeFile(sf, checker, file))
    },
  })
  async function finish(result: InitResult) {
    if (sourceFingerprint(readSources(root, true), graph.extractorVersion) !== graph.fingerprint) {
      throw new Error('Source changed during init. Run atelier init again.')
    }
    result.previews = await writePreviews(root, result, analyses)
    const final = await runProjectScan({ rootDir: root })
    result.fingerprint = final.graph.fingerprint
    await writeJson(output, result)
    return result
  }
  options.progress?.(`Project graph written (${graph.nodes.length} nodes, ${graph.edges.length} edges).`)

  let provider: string | null = null
  let model: string | null = null
  let analysisNotice: string | undefined
  if (!options.staticOnly) {
    const config = resolveAiConfig(root)
    const modelId = options.model ?? process.env.ATELIER_INIT_MODEL ?? lowCostModels[config.provider] ?? config.model
    try {
      ensureApiKeyPresent(config, root)
      provider = config.provider
      model = modelId
    } catch {
      analysisNotice = 'No API key for the configured provider. Running local analysis. Use atelier setup to enable model-assisted analysis.'
    }
  }

  const decisions = decisionEngine.parse(options.staticOnly ? 'off' : options.decisions ?? process.env.ATELIER_DECISIONS ?? 'off')
  let cached: InitResult | undefined
  if (!options.refresh) {
    const previous = await readJson<InitResult>(output).catch(error => {
      if (error instanceof SyntaxError) return undefined
      throw error
    })
    if (previous?.schemaVersion === 1 && previous.inputFingerprint === graph.fingerprint
      && previous.decisions === decisions && previous.provider === provider && previous.model === model && previous.analysisNotice === analysisNotice
      && previous.previews && previous.scenes && previous.variants && previous.states) {
      cached = previous
    }
    if (cached && [cached.scenes, cached.variants, cached.states].every(workflow => workflow.mode !== 'fallback')) {
      options.progress?.('Reusing discovery for this graph and model. Pass --refresh to run it again.')
      return finish(cached)
    }
  }

  const evidence = collectInitEvidence(root, graph)
  const request = model ? { rootDir: root, model, decisions } : undefined
  options.progress?.(analysisNotice ?? (request ? `Analyzing scenes, variants and states in parallel with ${model}.` : 'Analyzing scenes, variants and states locally.'))
  const [scenes, variants, states] = await Promise.all([
    cached && cached.scenes.mode !== 'fallback' ? cached.scenes : defineScenes(evidence, request),
    cached && cached.variants.mode !== 'fallback' ? cached.variants : defineVariants(evidence, request),
    cached && cached.states.mode !== 'fallback' ? cached.states : defineFrameStates(evidence, request),
  ])
  return finish({ schemaVersion: 1, inputFingerprint: graph.fingerprint, fingerprint: graph.fingerprint,
    decisions, provider, model, analysisNotice, scenes, variants, states })
}
