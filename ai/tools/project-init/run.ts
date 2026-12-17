import path from 'node:path'
import { ensureApiKeyPresent, resolveAiConfig } from '../provider'
import { readJson, runProjectScan, writeJson } from '../project-graph/run'
import { readSources, sourceFingerprint } from '../project-graph/source'
import { collectInitEvidence } from './evidence'
import { defineFrameStates, defineScenes, defineVariants } from './workflows'

export const initOutput = '.atelier/generated/init.json'

const lowCostModels: Readonly<Record<string, string>> = {
  gateway: 'openai/gpt-5-mini',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-4-5',
  google: 'gemini-2.5-flash-lite',
}

type InitResult = {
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
  refresh?: boolean
  progress?: (message: string) => void
} = {}): Promise<InitResult> {
  const root = path.resolve(options.rootDir ?? process.cwd())
  const { graph } = await runProjectScan({ rootDir: root })
  options.progress?.(`Project graph written (${graph.nodes.length} nodes, ${graph.edges.length} edges).`)
  const output = path.join(root, initOutput)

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

  if (!options.refresh) {
    const previous = await readJson<InitResult>(output).catch(error => {
      if (error instanceof SyntaxError) return undefined
      throw error
    })
    if (previous?.schemaVersion === 1 && previous.fingerprint === graph.fingerprint
      && previous.provider === provider && previous.model === model && previous.analysisNotice === analysisNotice
      && [previous.scenes, previous.variants, previous.states].every(workflow => workflow && workflow.mode !== 'fallback')) {
      options.progress?.('Reusing discovery for this graph and model. Pass --refresh to run it again.')
      return previous
    }
  }

  const evidence = collectInitEvidence(root, graph)
  const request = model ? { rootDir: root, model } : undefined
  options.progress?.(analysisNotice ?? (request ? `Analyzing scenes, variants and states in parallel with ${model}.` : 'Analyzing scenes, variants and states locally.'))
  const [scenes, variants, states] = await Promise.all([
    defineScenes(evidence, request),
    defineVariants(evidence, request),
    defineFrameStates(evidence, request),
  ])
  if (sourceFingerprint(readSources(root), graph.extractorVersion) !== graph.fingerprint) {
    throw new Error('Source changed during init. Run atelier init again to refresh its discovery.')
  }
  const result: InitResult = { schemaVersion: 1, fingerprint: graph.fingerprint, provider, model, analysisNotice, scenes, variants, states }
  await writeJson(output, result)
  return result
}
