import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { atelierDir, readPath } from '../layout'
import { posix, generatedPreview, isGeneratedPreview } from '../project-graph/source'
import type { FileAnalysis } from './analysis'
import { planAdapters, type AdapterResult } from './adapters'
import { emitFrame, PREVIEW_OF, typecheckGenerated } from './emit'
import { ProjectIndex } from './runtime-deps'
import { classifyComponent, type CandidateInput, type FramePlan, type NonVisual, type ProposalInput, type Scenario, type SkipRecord, type Unrealized } from './scenarios'
import { MediaResolver } from './values'
import type { InitResult } from './run'
import { axisFiles, localeSegment, type AxisCandidate } from './axes'
import { planScenes, type SceneRecord } from './scenes'
import type { Screen } from './evidence'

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
  /** Generated scene file → its flow, steps and the transitions (raw literal, trigger, evidence). */
  scenes: Record<string, SceneRecord>
  /** Generated adapter files (axes, providers, mock mirrors) → what they adapt. */
  adapters: Record<string, { kind: 'axes' | 'providers' | 'hook-mirror' | 'context-mirror' | 'variants' | 'types'; adapts: string[] }>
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
/**
 * `only` scopes generation to some source files (`atelier gen-frame`): frames
 * go to `target(name)` instead of `frames/auto/`, nothing else that init owns
 * (variants, axes, scenes, stale files) is touched, and `write: false` returns
 * the texts without writing. An existing file at a target is replaced only
 * with `force`.
 */
export interface ScopedGeneration {
  files: Set<string>
  target: (name: string) => string
  write: boolean
  force: boolean
}

export async function writePreviews(root: string, result: InitResult, analyses: Map<string, FileAnalysis>, only?: ScopedGeneration): Promise<PreviewReport & { output?: Record<string, string> }> {
  const dir = atelierDir(root)
  const atelier = posix(path.relative(root, dir))
  const report: PreviewReport = { files: [], skipped: [], nonVisual: [], frames: {}, findings: [], scenes: {}, adapters: {} }
  const files = new Map<string, string>()
  const screens = new Map<string, { frame: string; state: string }>()

  const variantPath = readPath(root, 'variants.ts')
  const previous = await readOptional(variantPath)
  const ownsVariants = !only && (previous === undefined || isGeneratedPreview(previous))
  const candidates: AxisCandidate[] = result.variants.candidates ?? []
  if (ownsVariants) {
    const axes = Object.fromEntries(result.variants.definitions.map(axis => [axis.key, {
      label: axis.label, description: axis.description, default: axis.default,
      values: axis.values.map(value => ({ value, label: value, description: value })),
    }]))
    files.set('variants.ts', 'export const variantAxes = ' + JSON.stringify(axes, null, 2) + ' as const\n')
    report.adapters['variants.ts'] = { kind: 'variants', adapts: Object.keys(axes) }
    if (Object.keys(axes).length) {
      // Types frames, scenes and providers against these axes (FrameMeta<'locale'>, variants.locale).
      files.set('atelier-env.d.ts', [
        "import type { variantAxes } from './variants'",
        '',
        "declare module '@iaragerardi/atelier/types' {",
        '  interface Register {',
        '    variants: typeof variantAxes',
        '  }',
        '}',
        '',
      ].join('\n'))
      report.adapters['atelier-env.d.ts'] = { kind: 'types', adapts: Object.keys(axes) }
    }
  }
  // Axes that apply in previews: declared ones, and promoted ones when variants.ts is Atelier's.
  const active = candidates.filter(axis => axis.status === 'declared' || (axis.status === 'promoted' && ownsVariants))
  for (const [file, text] of only ? [] : axisFiles(active, { root, atelier })) {
    files.set(file, text)
    report.adapters[file] = file === 'axes.tsx' ? { kind: 'axes', adapts: active.map(axis => axis.key) }
      : file === 'providers.tsx' ? { kind: 'providers', adapts: active.filter(axis => axis.adapters.some(item => item === 'hook-mirror' || item === 'next-intl')).map(axis => axis.key) }
        : { kind: 'hook-mirror', adapts: active.filter(axis => axis.hooks.some(hook => file.endsWith(hook.split('#')[0].replace(/^src\//, '').replace(/\.[cm]?[jt]sx?$/, '.tsx')))).map(axis => axis.key) }
  }
  const axisInfo = (key: string) => {
    const axis = active.find(item => item.key === key)
    if (!axis) return {}
    return {
      props: axis.props,
      hooks: axis.adapters.includes('hook-mirror') && files.has('providers.tsx') ? axis.hooks : [],
      ...(axis.adapters.includes('route-param') ? { route: localeSegment } : {}),
    }
  }
  const axes = [
    ...Object.entries(result.variants.declared).map(([key, axis]) => ({ key, values: axis.values, ...axisInfo(key) })),
    ...(ownsVariants ? result.variants.definitions.map(axis => ({ key: axis.key, values: axis.values, ...axisInfo(axis.key) })) : []),
  ]
  for (const axis of candidates) {
    if (axis.status !== 'proposed' || !axis.reason) continue
    report.skipped.push({ kind: 'axis', id: axis.key, reason: axis.reason as SkipRecord['reason'], detail: axis.detail ?? axisReasons[axis.reason] ?? axis.reason, evidence: axis.sources.map(source => source.evidence) })
  }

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
  const pending = only ? definitions.filter(item => only.files.has(item.file)) : definitions.filter(item => !item.name)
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

  type Planned = { plan: FramePlan; name: string; base: string; target: string; definition: Definition }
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
      if (route && component.exported === 'default') classified.plan.route = { pattern: routePattern(definition.file) ?? route.route }
      planned.push({ plan: classified.plan, name: '', base: baseName(component, definition.file, route?.route), target: '', definition })
    }
    return planned
  }
  /**
   * Names are stable across runs: a generated frame keeps the name its file
   * already has; a new frame takes its component (or route) name, and when
   * that is taken, the shortest distinguishing path (`ui/Button`). Adding a
   * component never renames an existing frame.
   */
  const assignNames = (items: Planned[]) => {
    const taken = new Set(definitions.filter(item => !only?.files.has(item.file)).map(item => item.name).filter((name): name is string => Boolean(name)))
    const sorted = [...items].sort((a, b) => a.plan.file + '#' + a.plan.exported < b.plan.file + '#' + b.plan.exported ? -1 : 1)
    for (const item of sorted) {
      const kept = only ? undefined : previousFrames.get(item.plan.file + '#' + item.plan.exported)?.name
      item.name = kept && !taken.has(kept) ? kept : ''
      if (item.name) taken.add(item.name)
    }
    for (const item of sorted) {
      if (item.name) continue
      const parts = item.plan.file.replace(/\.[cm]?[jt]sx?$/, '').split('/').slice(0, -1)
      let name = item.base
      for (let depth = 1; taken.has(name) && depth <= parts.length; depth++) name = parts.slice(-depth).join('/') + '/' + item.base
      if (taken.has(name)) name = item.plan.file + '#' + item.plan.exported
      item.name = name
      taken.add(name)
    }
    if (only) for (const item of items) item.target = only.target(item.name)
    // Readable file names: frames/auto/<name>.frame.tsx (`ui/Button` nests), unique even on case-insensitive disks.
    else {
      const used = new Set<string>()
      for (const item of sorted) {
        const stem = item.name.split('/').map(fileSegment).join('/')
        let target = 'frames/auto/' + stem + '.frame.tsx'
        for (let n = 2; used.has(target.toLowerCase()); n++) target = 'frames/auto/' + stem + '-' + n + '.frame.tsx'
        used.add(target.toLowerCase())
        item.target = target
      }
    }
  }
  const previousFrames = await generatedFrames(dir)
  const frames = pending.flatMap(plan)
  assignNames(frames)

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
      const axisSkips = report.skipped.filter(item => item.kind === 'axis')
      report.skipped.length = 0
      report.skipped.push(...axisSkips)
      report.nonVisual.length = 0
      frames.splice(0, frames.length, ...pending.flatMap(plan))
      assignNames(frames)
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
  for (const [file] of mirrors) {
    files.set(file, mirrors.get(file)!)
    report.adapters[file] = { kind: 'context-mirror', adapts: adapterPlan.mirrors.get(file) ?? [] }
  }

  if (only) {
    const output: Record<string, string> = {}
    for (const [file, body] of files) {
      const target = path.join(dir, file)
      const current = await readOptional(target)
      const text = generatedPreview(body)
      if (current !== undefined && current !== text && !only.force && (!isGeneratedPreview(current) || file.startsWith('frames/'))) {
        throw new Error(`${posix(path.relative(root, target))} already exists. Pass --force to replace it.`)
      }
      output[file] = text
    }
    if (only.write) {
      for (const [file, text] of Object.entries(output)) {
        await mkdir(path.dirname(path.join(dir, file)), { recursive: true })
        await writeFile(path.join(dir, file), text)
      }
      // The component now has a frame of its own; its generated auto frame would duplicate the name.
      for (const item of frames) {
        const auto = previousFrames.get(item.plan.file + '#' + item.plan.exported)
        if (auto) await unlink(path.join(dir, auto.file))
      }
      for (const [name, source] of media.placeholders) {
        await mkdir(path.join(dir, 'placeholders'), { recursive: true })
        await copyFile(source, path.join(dir, 'placeholders', name))
      }
    }
    report.files = Object.keys(output)
    return { ...report, output }
  }

  // Scenes from discovered flows.
  const sceneAxes = new Set([...Object.keys(result.variants.declared), ...(ownsVariants ? result.variants.definitions.map(axis => axis.key) : [])])
  const scenes = planScenes(result.scenes.definitions, {
    existing: new Set(result.scenes.existingScenes.map(scene => scene.name)),
    axes: sceneAxes,
    frameFor: (screen: Screen) => {
      const existing = screen.frames.find(frame => frame.states.length)
      return existing ? { frame: existing.name, state: existing.states[0] } : screens.get(screen.file)
    },
  })
  for (const [file, text] of scenes.files) files.set(file, text)
  report.scenes = scenes.records
  report.skipped.push(...(result.scenes.skipped ?? []), ...scenes.skipped)

  // Plan every write first; a user-owned target aborts before anything changes.
  const writes: [string, string][] = []
  for (const [file, body] of files) {
    const target = path.join(dir, file)
    const current = await readOptional(target)
    if (current !== undefined && !isGeneratedPreview(current)) throw new Error(`${posix(path.relative(root, target))} is yours (it was created or edited by hand), and init would write a generated file there. Move or rename it, then run atelier init again. Nothing was changed.`)
    if (current !== generatedPreview(body)) writes.push([target, generatedPreview(body)])
  }
  const stale: string[] = []
  const owned: [string, string][] = []
  for (const subdir of ['frames/auto', 'scenes/auto', 'mocks']) {
    for (const file of await listFiles(path.join(dir, subdir))) {
      const relative = subdir + '/' + file
      if (files.has(relative)) continue
      const text = await readOptional(path.join(dir, relative))
      if (text !== undefined && isGeneratedPreview(text)) stale.push(path.join(dir, relative))
      // An edited generated file is yours from now on; say so in its header.
      else if (text?.startsWith(GENERATED_HEADER)) owned.push([path.join(dir, relative), OWNED_HEADER + text.slice(text.indexOf('\n'))])
    }
  }
  for (const file of ['axes.tsx', 'providers.tsx', 'atelier-env.d.ts']) {
    if (files.has(file)) continue
    const text = await readOptional(path.join(dir, file))
    if (text !== undefined && isGeneratedPreview(text)) stale.push(path.join(dir, file))
  }
  for (const [target, text] of writes) {
    await mkdir(path.dirname(target), { recursive: true })
    const temporary = target + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, text)
    await rename(temporary, target)
  }
  for (const file of stale) await unlink(file)
  for (const [file, text] of owned) await writeFile(file, text)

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

const GENERATED_HEADER = '// Generated by atelier init '
const OWNED_HEADER = '// Owned by you (was generated by atelier init). Init no longer changes this file.'

const axisReasons: Record<string, string> = {
  'no-adapter': 'No prop, route param, hook mirror or provider can apply this axis in previews.',
  'too-few-consumers': 'Fewer than two files read it.',
  'model-rejected': 'The model review did not keep it as a global axis.',
  'invalid-default': 'Its default is not one of its values.',
}

/** Name in an existing generated frame (`export const meta = {"name":…`), kept across runs. */
/** Generated (unedited) frames under `frames/auto/`, by the component they preview (`file#export`). */
async function generatedFrames(dir: string): Promise<Map<string, { name: string; file: string }>> {
  const found = new Map<string, { name: string; file: string }>()
  for (const relative of (await listFiles(path.join(dir, 'frames/auto'))).sort()) {
    const file = 'frames/auto/' + relative
    const text = await readOptional(path.join(dir, file))
    if (!text || !isGeneratedPreview(text)) continue
    const source = text.split('\n')[1]
    const meta = /^export const meta = (\{.*\})$/m.exec(text)
    let name: string | undefined
    try { name = meta ? (JSON.parse(meta[1]) as { name?: string }).name : undefined } catch { name = undefined }
    if (source?.startsWith(PREVIEW_OF) && name) found.set(source.slice(PREVIEW_OF.length), { name, file })
  }
  return found
}

/** A frame name segment as a portable file name segment. */
const fileSegment = (segment: string) => segment.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '_') || '_'

const pascal = (text: string) => text.split(/[^A-Za-z0-9]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join('')

/** `VerifyEmailPage` for `/verify-email`, `ViewTokenPage` for `/view/[token]`, `HomePage` for `/`. */
function baseName(component: { name: string; exported: string }, file: string, route?: string): string {
  if (route !== undefined && component.exported === 'default') return (pascal(route) || 'Home') + 'Page'
  return component.name === 'default' ? path.basename(file).split('.')[0] : component.name
}

/** Route pattern of an app-router page, keeping dynamic and locale segments and dropping groups. */
function routePattern(file: string): string | undefined {
  const match = /^(?:src\/)?app\/(?:(.+)\/)?page\.[jt]sx?$/.exec(file)
  if (!match) return undefined
  return '/' + (match[1] ?? '').split('/').filter(part => part && !part.startsWith('(')).join('/')
}
