import path from 'node:path'
import { existsSync } from 'node:fs'
import { atelierDir } from '../layout'
import { posix } from '../project-graph/source'
import { hasAiConsent, resolveAiConfig, ensureApiKeyPresent } from '../provider'
import { writePreviews } from '../project-init/previews'
import { collectDiscovery, generatorVersion, scanForDiscovery, type InitResult } from '../project-init/run'
import { defineFrameStates, defineVariants } from '../project-init/workflows'
import { generateFrameInputSchema, type GenerateFrameInput, type GenerateFrameResult } from './schema'

/**
 * `atelier gen-frame`: the init pipeline scoped to one source file. The same
 * analysis, scenarios, adapters, type check and skip reasons apply; the frame
 * is written to `atelier/frames/<Name>.frame.tsx` (yours from then on) and its
 * generated auto frame, if any, is retired.
 */
export async function runGenerateFrame(rawInput: GenerateFrameInput, options: { rootDir?: string } = {}): Promise<GenerateFrameResult> {
  const input = generateFrameInputSchema.parse(rawInput)
  const root = path.resolve(options.rootDir ?? process.cwd())
  const absolute = path.resolve(root, input.componentPath)
  const file = posix(path.relative(root, absolute))
  if (file.startsWith('..') || path.isAbsolute(file)) throw new Error(`${input.componentPath} is outside the project root ${root}.`)
  if (!/\.[cm]?[jt]sx?$/.test(file)) throw new Error(`${file} is not a .tsx/.ts/.jsx/.js source file.`)
  if (!existsSync(absolute)) throw new Error(`${file} does not exist.`)
  const dir = atelierDir(root)
  const output = input.outputPath ? path.resolve(root, input.outputPath) : undefined
  if (output && !posix(path.relative(path.join(dir, 'frames'), output)).match(/^(?!\.\.)[^/].*\.frame\.tsx$/)) throw new Error('outputPath must be a .frame.tsx file under ' + posix(path.relative(root, path.join(dir, 'frames'))) + '/.')

  let model: string | null = null
  if (input.ai) {
    if (!hasAiConsent(root)) throw new Error('--ai needs a configured provider. Run `npx atelier setup --provider <name>` first.')
    const config = resolveAiConfig(root)
    ensureApiKeyPresent(config, root)
    model = config.model
  }
  const { graph, analyses, facts } = await scanForDiscovery(root)
  if (!analyses.has(file)) throw new Error(`${file} is not part of the project scan (ignored or generated path).`)
  const { axes, evidence } = collectDiscovery(root, graph, analyses, facts)
  // Generate from the component itself, also when a frame already represents it (replaced only with --force).
  const own = evidence.frames.find(frame => frame.file === file)
  const declared = evidence.frames.find(frame => frame.file !== file && frame.sources.includes(file))
  const base = own ?? declared
  evidence.frames = base ? [{ ...base, id: 'file:' + file, name: null, file, declared: [], sources: [file] }] : []
  const states = await defineFrameStates(evidence, model ? { rootDir: root, model, decisions: 'off' } : undefined)
  const variants = await defineVariants(evidence, axes)
  const result = {
    schemaVersion: 2, generator: generatorVersion(), inputFingerprint: graph.fingerprint, inputFiles: {}, fingerprint: graph.fingerprint,
    decisions: 'off', provider: null, model, states, variants,
    scenes: { mode: 'static', reviewed: 0, available: 0, definitions: [], screens: evidence.screens, existingScenes: evidence.existingScenes, transitions: [], globalNav: 0, skipped: [] },
  } as unknown as InitResult
  let targets = 0
  const report = await writePreviews(root, result, analyses, {
    files: new Set([file]), write: input.mode === 'write', force: input.force,
    target: name => {
      const safe = name.replace(/[^\w-]+/g, '-')
      if (!output) return 'frames/' + safe + '.frame.tsx'
      const relative = posix(path.relative(dir, output))
      return targets++ === 0 ? relative : relative.replace(/\.frame\.tsx$/, '-' + safe + '.frame.tsx')
    },
  })
  const files = Object.entries(report.output ?? {}).map(([relative, text]) => ({ path: posix(path.relative(root, path.join(dir, relative))), text }))
  const skipped = report.skipped.filter(item => item.file === file && item.kind !== 'axis').map(({ id, reason, detail }) => ({ id, reason, detail }))
  if (!files.some(item => item.path.endsWith('.frame.tsx'))) {
    throw new Error(`No frame for ${file}: ${skipped.map(item => `${item.id} (${item.reason}: ${item.detail})`).join('; ') || 'no exported component'}.`)
  }
  return { mode: input.mode, componentPath: file, files, skipped, model }
}
