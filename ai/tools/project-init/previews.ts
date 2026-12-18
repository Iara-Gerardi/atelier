import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { atelierDir, readPath } from '../layout'
import { hash, posix, generatedPreview, isGeneratedPreview } from '../project-graph/source'
import type { FileAnalysis } from './analysis'
import { planAdapters, type AdapterResult } from './adapters'
import { emitFrame, typecheckGenerated } from './emit'
import { ProjectIndex } from './runtime-deps'
import { classifyComponent, type CandidateInput, type FramePlan, type NonVisual, type ProposalInput, type Scenario, type SkipRecord, type Unrealized } from './scenarios'
import { MediaResolver } from './values'
import type { InitResult } from './run'

export interface FrameRecord {
  name: string
  source: string
  requires: string[]
  network: string[]
  contexts: FramePlan['contexts']
  scenarios: Scenario[]
  unrealized: Unrealized[]
}

export interface PreviewReport {
  files: string[]
  skipped: SkipRecord[]
  nonVisual: NonVisual[]
  /** Generated frame file (relative to the atelier directory) → what it renders and why. */
  frames: Record<string, FrameRecord>
  findings: { code: string; file: string; detail: string }[]
}

type Definition = InitResult['states']['definitions'][number] & { unrealized?: Unrealized[] }

async function readOptional(file: string) {
  try { return await readFile(file, 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

function readOptionalSync(file: string) {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

async function listFiles(dir: string, relative = ''): Promise<string[]> {
  const entries = await readdir(path.join(dir, relative), { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const entry of entries) {
    const file = relative ? relative + '/' + entry.name : entry.name
    if (entry.isDirectory()) files.push(...await listFiles(dir, file))
    else if (entry.isFile()) files.push(file)
  }
  return files
}

/**
 * Plan, type-check and write generated previews: frames from the Scenario IR,
 * context adapters, placeholder media and scenes. Edited files are never
 * overwritten, and nothing is changed when any target is owned by the user.
 */
export async function writePreviews(root: string, result: InitResult, analyses: Map<string, FileAnalysis>): Promise<PreviewReport> {
  const dir = atelierDir(root)
  const atelier = posix(path.relative(root, dir))
  const report: PreviewReport = { files: [], skipped: [], nonVisual: [], frames: {}, findings: [] }
  const files = new Map<string, string>()
  const screens = new Map<string, { frame: string; state: string }>()
  const names = new Set(result.states.definitions.map(item => item.name).filter((name): name is string => Boolean(name)))

  const variantPath = readPath(root, 'variants.ts')
  const previous = await readOptional(variantPath)
  const ownsVariants = previous === undefined || isGeneratedPreview(previous)
  if (ownsVariants) {
    const axes = Object.fromEntries(result.variants.definitions.map(axis => [axis.key, {
      label: axis.label, description: axis.description, default: axis.default,
      values: axis.values.map(value => ({ value, label: value, description: value })),
    }]))
    files.set('variants.ts', 'export const variantAxes = ' + JSON.stringify(axes, null, 2) + ' as const\n')
  }
  const axes = [
    ...Object.entries(result.variants.declared).map(([key, axis]) => ({ key, values: axis.values })),
    ...(ownsVariants ? result.variants.definitions : []),
  ]

  // Mock mirrors in the project stop the render-tree walk; Atelier's own generated mirrors do not.
  const mocked = new Set<string>()
  for (const file of await listFiles(path.join(dir, 'mocks'))) {
    const text = await readOptional(path.join(dir, 'mocks', file))
    if (text === undefined || isGeneratedPreview(text)) continue
    const target = (atelier.startsWith('src/') ? 'src/' : '') + file
    for (const candidate of [target, ...['.ts', '.tsx', '.js', '.jsx'].map(ext => target.replace(/\.[cm]?[jt]sx?$/, ext))]) {
      if (analyses.has(candidate)) mocked.add(candidate)
    }
  }
  const index = new ProjectIndex(analyses, mocked)
  const routes = result.scenes.screens.map(screen => screen.route)
  const media = new MediaResolver(root, dir, routes)

  // Contexts that visual candidates need, so adapters are planned once.
  const definitions = result.states.definitions as Definition[]
  const pending = definitions.filter(item => !item.name)
  const needed = new Set<string>()
  for (const item of pending) {
    for (const component of analyses.get(item.file)?.components ?? []) {
      if (component.kind !== 'visual' || component.async) continue
      const deps = index.runtime(component)
      if (!deps.serverOnly) for (const use of deps.contexts) needed.add(use.id)
    }
  }
  const adapterPlan = planAdapters(index, needed, {
    root, atelier, existing: file => readOptionalSync(path.join(dir, file)), isGenerated: isGeneratedPreview,
  })
  const adapters: Map<string, AdapterResult> = adapterPlan.adapters

  type Planned = { plan: FramePlan; name: string; target: string; definition: Definition }
  const plan = (definition: Definition) => {
    const planned: Planned[] = []
    const analysis = analyses.get(definition.file)
    const components = analysis?.components ?? []
    if (!components.length) {
      report.skipped.push({
        kind: 'frame', id: definition.file, file: definition.file,
        reason: analysis?.useServer ? 'use-server' : 'no-exported-component',
        detail: analysis?.useServer ? "The module is marked 'use server'." : 'No exported synchronous component (PascalCase function returning JSX) was found.',
      })
      return planned
    }
    const candidates = (definition.candidates as CandidateInput[])
    const proposed = (definition.proposed as ProposalInput[])
    for (const component of components) {
      const classified = classifyComponent(component, { index, media, adapters, axes, candidates, proposed })
      if (classified.kind === 'skip') { report.skipped.push(classified.record); continue }
      if (classified.kind === 'non-visual') {
        report.nonVisual.push(classified.entry)
        report.skipped.push({ kind: 'frame', id: definition.file + '#' + component.exported, file: definition.file, reason: 'non-visual', detail: `${component.name} is a ${classified.entry.kind}: ${classified.entry.reason}.` })
        continue
      }
      const route = result.scenes.screens.find(screen => screen.file === definition.file)
      const routeName = route?.route.split('/').filter(Boolean).join('-').replace(/[^\w-]/g, '')
      const proposedName = route && component.exported === 'default' ? (routeName ? routeName[0].toUpperCase() + routeName.slice(1) : 'Home') + 'Page'
        : component.name === 'default' ? path.basename(definition.file).split('.')[0] : component.name
      const id = hash(definition.file + '#' + component.exported).slice(0, 12)
      const name = names.has(proposedName) ? proposedName + '-' + id : proposedName
      names.add(name)
      planned.push({ plan: classified.plan, name, target: 'frames/auto/' + id + '.frame.tsx', definition })
    }
    return planned
  }
  const frames = pending.flatMap(plan)

  // Emit, type-check in memory, drop failing states (and failing mirrors), and re-check.
  const emit = (item: Planned) => emitFrame(item.plan, { name: item.name, frameFile: path.join(dir, item.target), root, adapters })
  let mirrors = new Map(adapterPlan.files)
  for (let pass = 0; pass < 3; pass++) {
    const generated = new Map<string, string>()
    const emitted = new Map<string, ReturnType<typeof emit>>()
    for (const item of frames) {
      const frame = emit(item)
      emitted.set(item.target, frame)
      generated.set(path.join(dir, item.target), frame.text)
    }
    for (const [file, text] of mirrors) generated.set(path.join(dir, file), text)
    const checked = typecheckGenerated(root, new Map([...generated].map(([file, text]) => [file, generatedPreview(text)])))
    if (checked.unavailable) {
      report.findings.push({ code: 'typecheck-unavailable', file: '', detail: 'Generated previews were not type-checked: ' + checked.unavailable })
      break
    }
    let changed = false
    for (const [file, ids] of adapterPlan.mirrors) {
      const errors = checked.diagnostics.get(path.join(dir, file))
      if (!errors?.length || !mirrors.has(file)) continue
      mirrors.delete(file)
      for (const id of ids) adapters.set(id, { unmet: 'the generated adapter does not type-check: ' + errors[0].message })
      changed = true
    }
    if (changed) {
      // Re-plan the frames that relied on a dropped adapter.
      names.clear()
      for (const item of definitions) if (item.name) names.add(item.name)
      report.skipped.length = 0
      report.nonVisual.length = 0
      frames.splice(0, frames.length, ...pending.flatMap(plan))
      continue
    }
    for (const item of frames) {
      const errors = checked.diagnostics.get(path.join(dir, item.target)) ?? []
      if (!errors.length) continue
      const states = emitted.get(item.target)!.states
      const failing = new Map<string, string>()
      for (const error of errors) {
        const key = [...states].find(([, ranges]) => ranges.some(([start, end]) => error.line >= start && error.line <= end))?.[0]
        if (key) { if (!failing.has(key)) failing.set(key, error.message) }
        else failing.set('*', error.message)
      }
      if (failing.has('*') || failing.size >= item.plan.scenarios.length) {
        report.skipped.push({ kind: 'frame', id: item.plan.file + '#' + item.plan.exported, file: item.plan.file, reason: 'type-error', detail: [...failing.values()][0] })
        item.plan.scenarios = []
      } else {
        for (const [key, message] of failing) {
          report.skipped.push({ kind: 'state', id: item.name + '/' + key, file: item.plan.file, reason: 'type-error', detail: message })
        }
        item.plan.scenarios = item.plan.scenarios.filter(planned => !failing.has(planned.scenario.key))
      }
      changed = true
    }
    const empty = frames.filter(item => !item.plan.scenarios.length)
    for (const item of empty) frames.splice(frames.indexOf(item), 1)
    if (!changed) break
  }

  for (const item of frames) {
    const frame = emit(item)
    files.set(item.target, frame.text)
    if (!screens.has(item.plan.file)) screens.set(item.plan.file, { frame: item.name, state: item.plan.scenarios[0].scenario.key })
    report.frames[item.target] = {
      name: item.name, source: item.plan.file + '#' + item.plan.exported, requires: item.plan.requires, network: item.plan.network,
      contexts: item.plan.contexts, scenarios: item.plan.scenarios.map(planned => planned.scenario), unrealized: item.plan.unrealized,
    }
    for (const finding of item.plan.findings) report.findings.push({ ...finding, file: item.plan.file })
  }
  // Unrealized candidates and proposals stay visible next to the definitions they came from.
  for (const definition of pending) {
    const unrealized = frames.filter(item => item.definition === definition).flatMap(item => item.plan.unrealized)
    if (unrealized.length) definition.unrealized = unrealized
    else delete definition.unrealized
  }
  for (const [file] of mirrors) files.set(file, mirrors.get(file)!)

  // Scenes (unchanged discovery; structured skip reasons).
  const sceneNames = new Set(result.scenes.existingScenes.map(scene => scene.name))
  for (const flow of result.scenes.definitions) {
    const steps = flow.steps.map(screen => {
      const existing = screen.frames.find(frame => frame.states.length)
      return existing ? { frame: existing.name, state: existing.states[0] } : screens.get(screen.file)
    })
    const missing = steps.findIndex(step => !step)
    const repeated = steps.findIndex((step, i) => i > 0 && step?.frame === steps[i - 1]?.frame)
    if (sceneNames.has(flow.name) || missing >= 0 || repeated >= 0) {
      report.skipped.push(sceneNames.has(flow.name)
        ? { kind: 'scene', id: flow.name, reason: 'scene-exists', detail: 'A scene with this name already exists.' }
        : missing >= 0 ? { kind: 'scene', id: flow.name, file: flow.steps[missing].file, reason: 'missing-step-frame', detail: `${flow.steps[missing].route} has no frame.` }
          : { kind: 'scene', id: flow.name, reason: 'same-frame-consecutive', detail: `${flow.steps[repeated].route} renders the same frame as the previous step.` })
      continue
    }
    sceneNames.add(flow.name)
    const nodes = Object.fromEntries(steps.map((step, i) => {
      const next = steps[i + 1]
      const href = flow.steps[i + 1]?.route
      const outcomes = next ? [{ ...next, href, id: 'step' + (i + 1), trigger: 'Open ' + href, description: flow.goal || 'Navigate to ' + href, default: true }] : []
      return ['step' + i, { ...step, outcomes }]
    }))
    files.set('scenes/auto/' + hash(flow.name).slice(0, 12) + '.scene.tsx',
      'export const meta = ' + JSON.stringify({ name: flow.name, category: 'Auto' }) + '\nexport default '
      + JSON.stringify({ initial: 'step0', nodes }, null, 2) + '\n')
  }

  // Plan every write first; a user-owned target aborts before anything changes.
  const writes: [string, string][] = []
  for (const [file, body] of files) {
    const target = path.join(dir, file)
    const current = await readOptional(target)
    if (current !== undefined && !isGeneratedPreview(current)) throw new Error('Existing preview at ' + target + '. Move or delete it, then run atelier init again.')
    if (current !== generatedPreview(body)) writes.push([target, generatedPreview(body)])
  }
  const stale: string[] = []
  for (const subdir of ['frames/auto', 'scenes/auto', 'mocks']) {
    for (const file of await listFiles(path.join(dir, subdir))) {
      const relative = subdir + '/' + file
      if (files.has(relative)) continue
      const text = await readOptional(path.join(dir, relative))
      if (text !== undefined && isGeneratedPreview(text)) stale.push(path.join(dir, relative))
    }
  }
  for (const [target, text] of writes) {
    await mkdir(path.dirname(target), { recursive: true })
    const temporary = target + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, text)
    await rename(temporary, target)
  }
  for (const file of stale) await unlink(file)

  // Bundled placeholder media; `atelier/placeholders/` is owned by Atelier.
  const placeholders = path.join(dir, 'placeholders')
  for (const [name, source] of [...media.placeholders].sort()) {
    const target = path.join(placeholders, name)
    if (existsSync(target) && readFileSync(target).equals(readFileSync(source))) continue
    await mkdir(placeholders, { recursive: true })
    await copyFile(source, target)
  }
  for (const file of await listFiles(placeholders)) if (!media.placeholders.has(file)) await unlink(path.join(placeholders, file))

  report.files = [...files.keys(), ...[...media.placeholders.keys()].sort().map(name => 'placeholders/' + name)]
  report.skipped.sort((a, b) => a.kind === b.kind ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.kind < b.kind ? -1 : 1)
  report.nonVisual.sort((a, b) => (a.file + a.export < b.file + b.export ? -1 : 1))
  report.findings.sort((a, b) => (a.file + a.code + a.detail < b.file + b.code + b.detail ? -1 : 1))
  return report
}
