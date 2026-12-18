import ts from 'typescript'
import path from 'node:path'
import { ImportRef, printJsxAttribute, printLit, type PrintContext } from './literals'
import type { AdapterResult } from './adapters'
import type { FramePlan } from './scenarios'
import { printNetworkMocks } from './network-mocks'
import { posix, sharedSourceFile } from '../project-graph/source'

/**
 * Prints a frame module from a FramePlan. Each state is a typed props object
 * (`satisfies React.ComponentProps<typeof Preview>`, so excess and union-member checks
 * apply) plus an exported, serializable `scenarios` entry the runtime reads.
 */

export interface EmittedFrame {
  text: string
  /** 1-based inclusive line ranges per state, for attributing type errors. */
  states: Map<string, [number, number][]>
}

const relativeImport = (fromFile: string, root: string, target: string) => {
  const relative = posix(path.relative(path.dirname(fromFile), path.join(root, target))).replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
  return relative.startsWith('.') ? relative : './' + relative
}

/** First body line of a generated frame: the component it previews (`file#export`). */
export const PREVIEW_OF = '// Preview of '

export function emitFrame(plan: FramePlan, options: { name: string; frameFile: string; root: string; adapters: Map<string, AdapterResult> }): EmittedFrame {
  const { frameFile, root } = options
  const used = new Set(['Preview', 'Props', 'ComponentProps', 'meta', 'scenarios', 'React'])
  const imports = new Map<string, { local: string; from: string; name: string }>()
  const importName = (ref: ImportRef) => {
    const key = (ref.project ? 'p:' : 'n:') + ref.from + '#' + ref.name
    const existing = imports.get(key)
    if (existing) return existing.local
    if (ref.project && ref.from === plan.file && ref.name === plan.exported) return 'Preview'
    let local = /^[A-Za-z_$][\w$]*$/.test(ref.local) ? ref.local : 'Imported'
    for (let n = 2; used.has(local); n++) local = ref.local + n
    used.add(local)
    imports.set(key, { local, from: ref.project ? relativeImport(frameFile, root, ref.from) : ref.from, name: ref.name })
    return local
  }
  const context: PrintContext = { importName }
  const adapterName = (id: string) => {
    const adapter = options.adapters.get(id)
    if (!adapter || 'unmet' in adapter) return undefined
    const local = importName(new ImportRef(adapter.module, adapter.export, adapter.export))
    return adapter.kind === 'provider' ? local + '.Provider' : local
  }

  const lines: string[] = []
  const ranges = new Map<string, [number, number][]>()
  const mark = (key: string, start: number) => {
    const list = ranges.get(key) ?? []
    list.push([start, lines.length])
    ranges.set(key, list)
  }
  const body: string[] = []
  const renders: string[] = []
  const bindings = Object.entries(plan.bindings)
  const variantArgs = bindings.length ? 'variants: Record<string, string>' : ''
  plan.scenarios.forEach((planned, index) => {
    const name = 'state' + index
    const entries: string[] = []
    for (const [prop, value] of planned.props) entries.push((/^[A-Za-z_$][\w$]*$/.test(prop) ? prop : JSON.stringify(prop)) + ': ' + printLit(value, context))
    for (const [prop, axis] of bindings) entries.push(JSON.stringify(prop) + ': variants[' + JSON.stringify(axis) + '] as Props[' + JSON.stringify(prop) + ']')
    const object = entries.length ? '{ ' + entries.join(', ') + ' }' : '{}'
    body.push(`// ${planned.scenario.key}`)
    body.push(variantArgs ? `const ${name} = (${variantArgs}) => (${object} satisfies Props)` : `const ${name} = ${object} satisfies Props`)
    let element = `<Preview {...${name}${variantArgs ? '(variants)' : ''}} />`
    for (const [id, value] of [...planned.contexts].reverse()) {
      const wrapper = adapterName(id)
      if (wrapper) element = `<${wrapper} ${printJsxAttribute('value', value, context)}>${element}</${wrapper}>`
    }
    // Network expectations become the runtime's state mocks (one mechanism for generated and hand-written frames).
    const network = printNetworkMocks(planned.scenario.network)
    renders.push(`  ${JSON.stringify(planned.scenario.key)}: { description: ${JSON.stringify(planned.scenario.description)}, scenario: scenarios[${JSON.stringify(planned.scenario.key)}],${network ? ` network: ${network},` : ''} render: (${bindings.length ? '{ variants }: { variants: Record<string, string> }' : ''}) => ${element} },`)
  })

  const component = plan.exported === 'default' ? 'Preview' : `{ ${plan.exported} as Preview }`
  // Identifies the component across runs, so a rerun keeps this file and its name.
  lines.push(`${PREVIEW_OF}${plan.file}#${plan.exported}`)
  lines.push(`import ${component} from ${JSON.stringify(relativeImport(frameFile, root, plan.file))}`)
  for (const item of [...imports.values()].sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : a.local < b.local ? -1 : 1)) {
    lines.push(item.name === 'default' ? `import ${item.local} from ${JSON.stringify(item.from)}` : `import { ${item.name === item.local ? item.name : item.name + ' as ' + item.local} } from ${JSON.stringify(item.from)}`)
  }
  lines.push('', '// React is the global type namespace from @types/react; no runtime import is needed.', 'type Props = React.ComponentProps<typeof Preview>', '')
  lines.push('export const meta = ' + JSON.stringify({ name: options.name, category: 'Auto', variants: plan.axes, ...(plan.route ? { route: plan.route } : {}) }))
  lines.push('', '/** Scenario per state: props with provenance, contexts, network expectations, steps and assertions. See atelier/generated/init.json. */')
  lines.push('export const scenarios = {')
  plan.scenarios.forEach(planned => lines.push(`  ${JSON.stringify(planned.scenario.key)}: ${JSON.stringify(planned.scenario)},`))
  lines.push('}', '')
  plan.scenarios.forEach((planned, index) => {
    const start = lines.length + 1
    lines.push(body[index * 2], body[index * 2 + 1])
    mark(planned.scenario.key, start)
  })
  lines.push('', 'export default {')
  plan.scenarios.forEach((planned, index) => {
    const start = lines.length + 1
    lines.push(renders[index])
    mark(planned.scenario.key, start)
  })
  lines.push('}', '')
  // The generated-file header adds one line above the body.
  const headerOffset = 1
  const states = new Map([...ranges].map(([key, list]) => [key, list.map(([start, end]) => [start + headerOffset, end + headerOffset] as [number, number])]))
  return { text: lines.join('\n'), states }
}

export interface Diagnostic { line: number; message: string }

/**
 * Type-check generated modules against the project, in memory. Returns
 * diagnostics per generated file, or `unavailable` when React's types cannot
 * be resolved (no installed dependencies), in which case nothing is gated.
 */
export function typecheckGenerated(root: string, files: Map<string, string>): { unavailable?: string; diagnostics: Map<string, Diagnostic[]> } {
  const diagnostics = new Map<string, Diagnostic[]>()
  if (!files.size) return { diagnostics }
  const configFile = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json')
  const config = configFile ? ts.readConfigFile(configFile, ts.sys.readFile) : { config: {} }
  const parsed = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, root)
  const options: ts.CompilerOptions = {
    ...parsed.options, noEmit: true, allowJs: true, skipLibCheck: true, incremental: false, composite: false,
    jsx: parsed.options.jsx ?? ts.JsxEmit.Preserve,
    moduleResolution: parsed.options.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
    module: parsed.options.module ?? ts.ModuleKind.ESNext,
    strict: parsed.options.strict ?? true,
  }
  const host = ts.createCompilerHost(options)
  const overlay = new Map([...files].map(([file, text]) => [path.resolve(file), text]))
  const read = host.readFile.bind(host)
  const exists = host.fileExists.bind(host)
  host.readFile = file => overlay.get(path.resolve(file)) ?? read(file)
  host.fileExists = file => overlay.has(path.resolve(file)) || exists(file)
  // Generated folders may not exist on disk yet; module resolution checks directories first.
  const directories = new Set([...overlay.keys()].flatMap(file => {
    const parents: string[] = []
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) parents.push(dir)
    return parents
  }))
  const directoryExists = host.directoryExists?.bind(host)
  host.directoryExists = dir => directories.has(path.resolve(dir)) || (directoryExists ? directoryExists(dir) : ts.sys.directoryExists(dir))
  host.getSourceFile = (file, version) => {
    const text = overlay.get(path.resolve(file))
    if (text !== undefined) return ts.createSourceFile(file, text, version, true, ts.ScriptKind.TSX)
    const source = read(file)
    return source === undefined ? undefined : sharedSourceFile(options, file, source, version)
  }
  const ambient = parsed.fileNames.filter(file => file.endsWith('.d.ts'))
  const program = ts.createProgram([...overlay.keys(), ...ambient], options, host)
  for (const file of overlay.keys()) {
    const sf = program.getSourceFile(file)
    if (!sf) continue
    const list = [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)].map(item => ({
      code: item.code,
      line: item.start === undefined ? 0 : sf.getLineAndCharacterOfPosition(item.start).line + 1,
      message: ts.flattenDiagnosticMessageText(item.messageText, '\n'),
    }))
    const missingReact = list.find(item => (item.code === 2307 || item.code === 7016) && /['"]react['"]/.test(item.message) || item.code === 7026)
    if (missingReact) return { unavailable: missingReact.message, diagnostics: new Map() }
    if (list.length) diagnostics.set(file, list.map(({ line, message }) => ({ line, message })))
  }
  return { diagnostics }
}

