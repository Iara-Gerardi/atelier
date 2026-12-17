import { sampleValue } from './fixtures'
import ts from 'typescript'
import path from 'node:path'
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { atelierDir, readPath } from '../layout'
import { hash, posix, generatedPreview, isGeneratedPreview } from '../project-graph/source'
import type { InitResult } from './run'

type Prop = { name: string; value: string; options: string[] }
type Component = { name: string; imported: string; props: Prop[] }

export function componentsOf(sf: ts.SourceFile, checker: ts.TypeChecker): Component[] {
  const module = checker.getSymbolAtLocation(sf)
  if (!module || /^\s*['"]use server['"]/.test(sf.text)) return []
  const components: Component[] = []
  for (const symbol of checker.getExportsOfModule(module)) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declaration = target.valueDeclaration
    if (!declaration || declaration.getSourceFile() !== sf) continue
    const imported = symbol.name
    const name = imported === 'default' ? target.name : imported
    if (imported !== 'default' && name !== 'default' && !/^[A-Z][\w$]*$/.test(name)) continue
    const signature = checker.getTypeOfSymbolAtLocation(target, declaration).getCallSignatures()[0]
    if (!signature) continue
    const returns = checker.typeToString(signature.getReturnType())
    if (returns.startsWith('Promise<')) continue
    if (imported !== 'default' && !/Element|ReactNode|any/.test(returns)) continue
    const parameter = signature.parameters[0]
    const props: Prop[] = []
    if (parameter) {
      const type = checker.getTypeOfSymbolAtLocation(parameter, declaration)
      // A discriminated union exposes only shared properties on the union
      // itself. Include the required fields of each branch for its controls.
      const shared = new Set(type.getProperties().map(p => p.name))
      const properties = new Map(type.getProperties().map(p => [p.name, p]))
      if (type.isUnion()) {
        for (const branch of type.types) {
          for (const prop of branch.getProperties()) {
            if (!properties.has(prop.name) && !(prop.flags & ts.SymbolFlags.Optional)) properties.set(prop.name, prop)
          }
        }
      }
      for (const prop of properties.values()) {
        if (!/^[a-zA-Z_][\w-]*$/.test(prop.name) || ['key', 'ref', '__proto__', 'dangerouslySetInnerHTML'].includes(prop.name)) continue
        const rawType = checker.getTypeOfSymbolAtLocation(prop, declaration)
        const propType = checker.getNonNullableType(rawType)
        const options = propType.isUnion() ? propType.types.filter(t => t.isStringLiteral()).map(t => t.value) : []
        const optional = Boolean(prop.flags & ts.SymbolFlags.Optional)
        const inherited = prop.declarations?.every(item => item.getSourceFile().fileName.includes('/node_modules/'))
        const label = prop.name === 'children' && /(?:Button|Badge|Link|Card|Tab|Label|Btn)$/.test(name)
        if (optional && inherited && !label && !['disabled', 'checked', 'required', 'readOnly'].includes(prop.name)) continue
        if (optional && !label && !options.length && !(propType.flags & ts.TypeFlags.BooleanLike)) continue
        const value = options.length ? JSON.stringify(options[0]) : label ? JSON.stringify(name.replace(/([a-z])([A-Z])/g, '$1 $2'))
          : sampleValue(checker, rawType, prop.name)
        props.push({ name: prop.name, options: shared.has(prop.name) ? options : [], value })
      }
    }
    components.push({ name, imported, props })
  }
  return components.sort((a, b) => Number(b.imported === 'default') - Number(a.imported === 'default'))
}

function frameSource(component: Component, file: string, name: string, source: string, result: InitResult, autoVariants: boolean) {
  const frame = result.states.definitions.find(item => item.file === file)!
  const base = new Map(component.props.map(prop => [prop.name, prop.value]))
  const axes: string[] = []
  const cases = new Map<string, Map<string, string>>()
  const declared = Object.entries(result.variants.declared).map(([key, axis]) => ({ key, values: axis.values }))
  for (const prop of component.props) {
    const axis = [...declared, ...result.variants.definitions].find(item => item.key === prop.name
      && item.values.every(value => prop.options.includes(value)))
    if (axis && (Object.hasOwn(result.variants.declared, axis.key) || autoVariants)) {
      axes.push(axis.key)
      base.set(prop.name, 'variants[' + JSON.stringify(axis.key) + ']')
      continue
    }
    const values = prop.value === 'false' ? [true] : prop.options
    for (const value of values) {
      const candidate = frame.candidates.find(item => item.axis === prop.name && item.value === value)
      const proposal = frame.proposed.find(item => candidate?.evidence.some(ref =>
        item.evidence.some(hit => hit.file === ref.file && hit.line === ref.line && hit.label === prop.name + '=' + value)))
      let key = proposal?.key ?? candidate?.id ?? (value === true ? prop.name : value)
      if (!key || cases.has(key) || key === '__proto__' || (key === 'default' && value === true)) key = prop.name + '-' + value
      cases.set(key, new Map([[prop.name, JSON.stringify(value)]]))
    }
  }
  if (!component.props.some(prop => prop.options.length && !axes.includes(prop.name))) cases.set('default', new Map())
  const states = [...cases].sort(([a], [b]) => Number(b === 'default') - Number(a === 'default'))
  const importName = component.imported === 'default' ? 'Preview' : '{ ' + component.imported + ' as Preview }'
  const lines = [
    '// Atelier typed fixtures v1',
    'import ' + importName + ' from ' + JSON.stringify(source),
    'export const meta = ' + JSON.stringify({ name, category: 'Auto', variants: axes }),
    'export default {',
  ]
  for (const [key, overrides] of states) {
    const props = [...new Map([...base, ...overrides])].map(([key, value]) => JSON.stringify(key) + ': ' + value)
    const args = axes.length ? '{ variants }: { variants: Record<string, string> }' : ''
    const description = frame.proposed.find(item => item.key === key)?.description ?? name + ' · ' + key
    const attributes = props.length ? ' {...({' + props.join(', ') + '} as unknown as React.ComponentProps<typeof Preview>)}' : ''
    lines.push('  ' + JSON.stringify(key) + ': { description: ' + JSON.stringify(description)
      + ', render: (' + args + ') => <Preview' + attributes + ' /> },')
  }
  return { text: [...lines, '}', ''].join('\n'), state: states[0][0] }
}

async function readOptional(file: string) {
  try { return await readFile(file, 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

export async function writePreviews(root: string, result: InitResult, components: Map<string, Component[]>) {
  const dir = atelierDir(root)
  const files = new Map<string, string>()
  const screens = new Map<string, { frame: string; state: string }>()
  const skipped: string[] = []
  const names = new Set(result.states.definitions.map(item => item.name))
  const variantPath = readPath(root, 'variants.ts')
  const previous = await readOptional(variantPath)
  if (previous === undefined || isGeneratedPreview(previous)) {
    const axes = Object.fromEntries(result.variants.definitions.map(axis => [axis.key, {
      label: axis.label, description: axis.description, default: axis.default,
      values: axis.values.map(value => ({ value, label: value, description: value })),
    }]))
    files.set('variants.ts', 'export const variantAxes = ' + JSON.stringify(axes, null, 2) + ' as const\n')
  }
  for (const item of result.states.definitions) {
    if (item.name) continue
    const candidates = components.get(item.file) ?? []
    if (!candidates.length) skipped.push(item.file)
    for (const component of candidates) {
      const route = result.scenes.screens.find(screen => screen.file === item.file)
      const routeName = route?.route.split('/').filter(Boolean).join('-').replace(/[^\w-]/g, '')
      const proposed = route && component.imported === 'default' ? (routeName ? routeName[0].toUpperCase() + routeName.slice(1) : 'Home') + 'Page'
        : component.name === 'default' ? path.basename(item.file).split('.')[0] : component.name
      const id = hash(item.file + '#' + component.imported).slice(0, 12)
      const name = names.has(proposed) ? proposed + '-' + id : proposed
      names.add(name)
      const source = posix(path.relative(path.join(dir, 'frames/auto'), path.join(root, item.file))).replace(/\.[jt]sx?$/, '')
      const frame = frameSource(component, item.file, name, source, result, files.has('variants.ts'))
      files.set('frames/auto/' + id + '.frame.tsx', frame.text)
      if (!screens.has(item.file)) screens.set(item.file, { frame: name, state: frame.state })
    }
  }
  const sceneNames = new Set(result.scenes.existingScenes.map(scene => scene.name))
  for (const flow of result.scenes.definitions) {
    const steps = flow.steps.map(screen => {
      const existing = screen.frames.find(frame => frame.states.length)
      return existing ? { frame: existing.name, state: existing.states[0] } : screens.get(screen.file)
    })
    if (sceneNames.has(flow.name) || steps.some((step, i) => !step || step.frame === steps[i - 1]?.frame)) {
      skipped.push(flow.name)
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
  for (const subdir of ['frames/auto', 'scenes/auto']) {
    const folder = path.join(dir, subdir)
    await mkdir(folder, { recursive: true })
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name)
      if (entry.isFile() && !files.has(subdir + '/' + entry.name) && isGeneratedPreview(await readOptional(file) ?? '')) await unlink(file)
    }
  }
  for (const [file, body] of files) {
    const target = path.join(dir, file)
    const current = await readOptional(target)
    if (current !== undefined && !isGeneratedPreview(current)) throw new Error('Existing preview at ' + target)
    if (current === generatedPreview(body)) continue
    const temporary = target + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, generatedPreview(body))
    await rename(temporary, target)
  }
  return { files: [...files.keys()], skipped }
}
