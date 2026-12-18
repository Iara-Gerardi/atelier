import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { generateAtelierText, hasAiConsent, resolveDefaultModel } from '../provider'
import { isGeneratedPreview } from '../project-graph/source'
import { buildFrameCatalog, readVariantRegistry, type FrameCatalogEntry } from './infer'
import { buildScenePrompt } from './prompt'
import { normalizeSceneSource } from './normalize'
import { resolveSceneOutputPath, toPosix } from './paths'
import {
  generateSceneInputSchema,
  type GenerateSceneInput,
  type GenerateSceneResult,
} from './schema'

function assertEntryFrame(catalog: FrameCatalogEntry[], entryFrame: string, entryState: string): void {
  const frame = catalog.find((entry) => entry.name === entryFrame)
  if (!frame) {
    throw new Error(
      `entryFrame "${entryFrame}" is not a registered frame. Known frames: ${catalog
        .map((entry) => entry.name)
        .join(', ')}.`
    )
  }
  if (entryState && !frame.states.includes(entryState)) {
    throw new Error(
      `entryState "${entryState}" is not a state of "${entryFrame}". States: ${frame.states.join(', ')}.`
    )
  }
}

export async function runGenerateScene(
  rawInput: GenerateSceneInput,
  options: { rootDir?: string; calledFrom?: 'cli' | 'mcp' | 'tool' | 'unknown' } = {}
): Promise<GenerateSceneResult> {
  const input = generateSceneInputSchema.parse(rawInput)
  const rootDir = path.resolve(options.rootDir ?? process.cwd())
  const calledFrom = options.calledFrom ?? 'unknown'
  // Scenes from observed navigation are written by `atelier init`; this command asks a model, so it needs consent.
  if (!hasAiConsent(rootDir) && !input.model) {
    throw new Error('gen-scene asks a model to wire frames. Run `npx atelier setup --provider <name>` (or pass --model) first. Flows observed in your routes are written by `npx atelier init` under atelier/scenes/auto/.')
  }
  const model = input.model ?? resolveDefaultModel(rootDir)

  const catalog = await buildFrameCatalog(rootDir)
  if (catalog.length === 0) {
    throw new Error('No frames found under atelier/frames/. Create frames before generating a scene.')
  }
  assertEntryFrame(catalog, input.entryFrame, input.entryState)
  const variants = await readVariantRegistry(rootDir)

  console.log(`[generate-scene] called from: ${calledFrom}`)
  console.log('[generate-scene] analysis', {
    name: input.name,
    mode: input.mode,
    model,
    entryFrame: input.entryFrame,
    entryState: input.entryState || '(first state)',
    framesAllowed: input.frames.length > 0 ? input.frames : '(any)',
    catalogSize: catalog.length,
  })

  const allowedCatalog =
    input.frames.length > 0 ? catalog.filter((entry) => input.frames.includes(entry.name)) : catalog

  const prompt = buildScenePrompt({
    name: input.name,
    description: input.description,
    category: input.category,
    tags: input.tags,
    entryFrame: input.entryFrame,
    entryState: input.entryState,
    catalog: allowedCatalog,
    variants,
  })

  const generatedText = await generateAtelierText({ prompt, model, rootDir })
  const sceneSource = normalizeSceneSource(generatedText, {
    sceneName: input.name,
    category: input.category,
    tags: input.tags,
    catalog: allowedCatalog,
  })

  const outputAbsolutePath = resolveSceneOutputPath(rootDir, input.name, input.outputPath)
  if (input.mode === 'write') {
    const current = await readFile(outputAbsolutePath, 'utf8').catch(() => undefined)
    if (current !== undefined && current !== sceneSource && !input.force && !isGeneratedPreview(current)) {
      throw new Error(`${toPosix(path.relative(rootDir, outputAbsolutePath))} already exists. Pass --force to replace it.`)
    }
    await mkdir(path.dirname(outputAbsolutePath), { recursive: true })
    await writeFile(outputAbsolutePath, sceneSource, 'utf8')
  }

  return {
    mode: input.mode,
    outputPath: toPosix(path.relative(rootDir, outputAbsolutePath)),
    sceneSource,
    sceneName: input.name,
    model,
  }
}
