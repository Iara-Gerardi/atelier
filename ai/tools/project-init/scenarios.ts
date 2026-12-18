import { createHash } from 'node:crypto'
import type { ComponentInfo, FetchPattern, JsxUsage, NetworkSite, PropBranch, PropInfo, Target } from './analysis'
import { at } from './analysis'
import type { Adapter } from './adapters'
import { Jsx, Media, Unresolved, isPlainObject, mapLit, someLit, textOf, toJson, type JsxNode, type Lit } from './literals'
import type { ProjectIndex, RuntimeDeps } from './runtime-deps'
import type { MediaResolver } from './values'

/**
 * Scenario IR: a serializable description of one preview state, produced from
 * static discovery and consumed by the frame writer and by the runtime.
 *
 * A scenario says which props to pass (each with where the value came from),
 * which React contexts to provide through a test adapter, which network
 * requests the state expects and how to answer them, which interaction steps
 * reach it, and at least one observable assertion. It never contains code to
 * evaluate: values are JSON (JSX and imports are summarized as `$jsx`/`$import`).
 */

export type ValueSource = 'usage' | 'public' | 'import' | 'component-default' | 'synthetic' | 'context-default' | 'model'

export interface Provenance {
  source: ValueSource
  /** file:line of the usage, constant or public file the value was copied from. */
  ref?: string
  detail?: string
}

/** How a user finds an element: by role and accessible name, or by visible text. */
export type Locator = { role: string; name?: string } | { text: string }

export interface Step { action: 'click'; target: Locator }

export type Assertion =
  /** Mounted without a render error (the output may be empty). */
  | { assert: 'mounts' }
  /** Shows visible content. */
  | { assert: 'visible' }
  | { assert: 'text'; text: string }
  | { assert: 'role'; role: string; name?: string }
  | { assert: 'enabled'; target: Locator }
  /** Renders differently from another state of the same frame. */
  | { assert: 'differs'; from: string }

export type NetworkResponse = { status: number; json?: unknown; delayMs?: number } | 'pending' | 'network-error'

export interface NetworkExpectation {
  match: { method: string; url: string }
  respond: NetworkResponse
  /** file:line of the request in the component's render tree. */
  evidence: string
}

export interface Scenario {
  key: string
  description: string
  origin: 'static' | 'usage' | 'context' | 'model'
  props: Record<string, Provenance & { value: unknown }>
  /** Context id (`file#Name`) → value provided through the frame's test adapter. */
  context?: Record<string, Provenance & { value: unknown; adapter: string }>
  network: NetworkExpectation[]
  steps: Step[]
  assert: Assertion[]
  evidence: string[]
  /** Keys of identical scenarios merged into this one. */
  aliases?: string[]
}

export type ReasonCode =
  | 'async-component' | 'server-only' | 'no-exported-component' | 'use-server' | 'non-visual'
  | 'needs-fixture' | 'fixture-truncated' | 'type-error'
  | 'missing-step-frame' | 'same-frame-consecutive' | 'scene-exists'
  | 'redirect-only-route' | 'dynamic-target-unmatched' | 'scene-cap'
  | 'no-adapter' | 'too-few-consumers' | 'context-scenarios' | 'model-rejected' | 'invalid-default'

export interface SkipRecord {
  kind: 'frame' | 'state' | 'scene' | 'axis'
  id: string
  file?: string
  reason: ReasonCode
  detail: string
  chain?: string[]
  evidence?: string[]
}

export interface Unrealized { key: string; origin: 'static' | 'model'; reason: string; evidence: string[] }

export interface FrameContext {
  id: string
  name: string
  /** Where the app provides it: layouts on the routes that render the component. */
  providedBy: string[]
  adapter?: string
  unmet?: string
}

/** A scenario plus the printable values behind it. */
export interface Planned {
  scenario: Scenario
  props: Map<string, Lit>
  contexts: Map<string, Lit>
}

export interface FramePlan {
  file: string
  exported: string
  component: ComponentInfo
  requires: string[]
  network: string[]
  contexts: FrameContext[]
  axes: string[]
  /** Prop → axis whose current value it receives. */
  bindings: Record<string, string>
  /** Next.js route of a page frame (`meta.route`), with the locale segment when there is one. */
  route?: { pattern: string }
  scenarios: Planned[]
  unrealized: Unrealized[]
  skipped: SkipRecord[]
  findings: { code: string; detail: string }[]
}

export interface CandidateInput {
  id: string
  axis: string
  value: string | boolean
  component?: string
  subject?: string
  evidence: { file: string; line: number }[]
}

export interface ProposalInput {
  key: string
  description: string
  evidence: { file: string; line: number; label: string }[]
}

export interface PlanInput {
  index: ProjectIndex
  media: MediaResolver
  adapters: Map<string, Adapter | { unmet: string }>
  /**
   * Global axes. A frame subscribes to an axis when a prop binds to it (same
   * name, or one of `props`, with every axis value allowed), when its render
   * tree calls one of `hooks`, or, for `route`, when the component is a page
   * under the axis route segment (`[locale]`).
   */
  axes: { key: string; values: string[]; props?: string[]; hooks?: string[]; route?: RegExp }[]
  candidates: CandidateInput[]
  proposed: ProposalInput[]
}

export type Classified =
  | { kind: 'frame'; plan: FramePlan }
  | { kind: 'skip'; record: SkipRecord }
  | { kind: 'non-visual'; entry: NonVisual }

export interface NonVisual {
  file: string
  export: string
  kind: 'provider' | 'controller'
  reason: string
  provides: string[]
  network: string[]
}

const SYNTHETIC_TEXT = 'Synthetic content'
const ICON_NODE: JsxNode = {
  tag: 'svg', attrs: [['data-atelier-synthetic', 'icon'], ['viewBox', '0 0 16 16'], ['width', 16], ['height', 16], ['aria-hidden', 'true'], ['fill', 'none'], ['stroke', 'currentColor']],
  children: [{ tag: 'path', attrs: [['d', 'M3 8h10M8 3v10']], children: [] }],
}
const TEXT_NODE: JsxNode = { tag: 'span', attrs: [['data-atelier-synthetic', 'children']], children: [SYNTHETIC_TEXT] }

const stateKey = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()

function rankUsages(usages: JsxUsage[]): JsxUsage[] {
  const signature = (usage: JsxUsage) => JSON.stringify(Object.keys(usage.attrs).sort())
  const frequency = new Map<string, number>()
  for (const usage of usages) frequency.set(signature(usage), (frequency.get(signature(usage)) ?? 0) + 1)
  return [...usages].sort((a, b) => Number(b.complete) - Number(a.complete) || Number(b.dev) - Number(a.dev)
    || frequency.get(signature(b))! - frequency.get(signature(a))! || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))
}

function hashOf(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

/** Decide whether a component becomes a frame, and plan its scenarios. */
export function classifyComponent(component: ComponentInfo, input: PlanInput): Classified {
  const { index } = input
  const id = component.file + '#' + component.exported
  if (component.async) {
    return { kind: 'skip', record: { kind: 'frame', id, file: component.file, reason: 'async-component', detail: `${component.name} is an async server component; previews render client components only.`, evidence: [at(component)] } }
  }
  const deps = index.runtime(component)
  if (component.kind !== 'visual') {
    const decl = index.decls.get(component.decl)
    return {
      kind: 'non-visual', entry: {
        file: component.file, export: component.exported, kind: component.kind, reason: component.kindReason,
        provides: [...new Set(decl?.provides.map(item => item.id) ?? [])].sort(),
        network: deps.network.map(site => at(site)),
      },
    }
  }
  if (deps.serverOnly) {
    return { kind: 'skip', record: {
      kind: 'frame', id, file: component.file, reason: 'server-only',
      detail: `${component.name} ${deps.serverOnly.reason} (${at(deps.serverOnly.evidence)}).`,
      chain: deps.serverOnly.chain, evidence: [at(deps.serverOnly.evidence)],
    } }
  }
  return planFrame(component, deps, input)
}

function planFrame(component: ComponentInfo, deps: RuntimeDeps, input: PlanInput): Classified {
  const { index, media } = input
  const id = component.file + '#' + component.exported
  const usages = rankUsages(index.usages.get(id) ?? [])
  const best = usages[0]
  const plan: FramePlan = {
    file: component.file, exported: component.exported, component, requires: [], network: [], contexts: [], axes: [], bindings: {},
    scenarios: [], unrealized: [], skipped: [], findings: [],
  }
  if (deps.network.length || deps.serverActions.length) {
    plan.requires.push('network')
    plan.network = [...deps.network.map(site => at(site)), ...deps.serverActions.map(site => at(site) + ' (server action)')]
  }

  // --- Values -----------------------------------------------------------------
  const mediaUses = (prop: string, path: string) => component.media.filter(use => use.prop === prop && use.path === path)
  const fixture: string[] = []
  const resolveValue = (prop: PropInfo): { value: Lit; provenance: Provenance } => {
    let source: ValueSource = 'synthetic'
    let ref: string | undefined
    const details = new Set<string>()
    const value = mapLit(prop.sample, (item, path) => {
      if (!(item instanceof Media)) return undefined
      const resolved = media.resolve(item, component.name, mediaUses(prop.name, path.map(part => /^\d+$/.test(part) ? '*' : part).join('.')))
      if (resolved.source === 'public' && source === 'synthetic') { source = 'public'; ref = resolved.ref }
      if (resolved.detail) details.add(resolved.detail)
      return resolved.value
    })
    if (someLit(value, item => item instanceof Unresolved)) fixture.push(prop.name)
    return { value, provenance: { source, ...(ref ? { ref } : {}), detail: [prop.kind === 'function' ? 'callback stub' : 'from the prop type', ...details].join('; ') } }
  }

  // Composition: children and accessible name, from the best usage or synthetic.
  const forwardsChildren = component.children.accepted && component.children.forwarded
  const iconUsages = usages.filter(usage => (usage.summary.svg || usage.summary.icon) && !usage.summary.text)
  const iconLike = component.children.accepted && (iconUsages.length > 0
    || (!usages.some(usage => usage.summary.text) && /Icon/.test(component.name)))
  const label = usages.find(usage => typeof usage.attrs['aria-label'] === 'string')
  let children: { value: Lit; provenance: Provenance } | undefined
  const childUsage = usages.find(usage => usage.children?.length)
  if (component.children.accepted && childUsage?.children) {
    const nodes = childUsage.children
    const value = nodes.length === 1 ? (typeof nodes[0] === 'string' ? nodes[0] : new Jsx(nodes[0])) : new Jsx({ tag: '', attrs: [], children: nodes })
    children = { value, provenance: { source: 'usage', ref: at(childUsage), detail: 'children copied from a consumer' } }
  } else if (component.children.accepted && (component.children.required || forwardsChildren)) {
    children = iconLike
      ? { value: new Jsx(ICON_NODE), provenance: { source: 'synthetic', detail: 'bundled placeholder icon' } }
      : { value: new Jsx(TEXT_NODE), provenance: { source: 'synthetic', detail: 'labelled synthetic composition' } }
  }
  const ariaLabel: { value: Lit; provenance: Provenance } | undefined = iconLike && component.acceptsAriaLabel
    ? label ? { value: label.attrs['aria-label'] as string, provenance: { source: 'usage', ref: label.refs['aria-label'] ?? at(label) } }
      : { value: 'Synthetic icon', provenance: { source: 'synthetic', detail: 'no consumer names this control' } }
    : undefined

  // --- Global axes bound to enum props -------------------------------------------
  const bound = new Map<string, string>()
  for (const branch of component.branches) {
    for (const prop of branch.props) {
      if (prop.kind !== 'enum' || bound.has(prop.name)) continue
      const axis = input.axes.find(item => (item.key === prop.name || item.props?.includes(prop.name)) && item.values.every(value => prop.options.includes(value)))
      if (axis) { bound.set(prop.name, axis.key); plan.bindings[prop.name] = axis.key; if (!plan.axes.includes(axis.key)) plan.axes.push(axis.key) }
    }
  }
  // Subscription by dependency: the render tree reads the axis through a hook, or the page sits under its route segment.
  const closure = index.closure(component.decl)
  for (const axis of input.axes) {
    if (plan.axes.includes(axis.key)) continue
    if (axis.hooks?.some(hook => closure.has(hook)) || (axis.route && component.exported === 'default' && axis.route.test(component.file))) plan.axes.push(axis.key)
  }
  plan.axes.sort()

  // --- Scenarios ---------------------------------------------------------------
  type Draft = { key: string; description: string; origin: Scenario['origin']; props: Map<string, { value: Lit; provenance: Provenance }>; contexts?: Map<string, { value: Lit; provenance: Provenance }>; network?: NetworkExpectation[]; steps?: Step[]; assert: Assertion[]; evidence: string[] }
  const drafts: Draft[] = []
  const discriminated = component.branches.length > 1
  const bases: { branch: PropBranch; props: Draft['props']; key: string }[] = []

  component.branches.forEach((branch, index) => {
    const props: Draft['props'] = new Map()
    for (const prop of branch.props) {
      if (prop.name === 'children' || bound.has(prop.name)) continue
      if (prop.optional) continue
      const used = best?.attrs[prop.name]
      if (used !== undefined && used !== 'callback') {
        props.set(prop.name, { value: used, provenance: { source: 'usage', ref: best!.refs[prop.name] ?? at(best!) } })
      } else if (prop.kind === 'enum' && prop.options.length) {
        props.set(prop.name, { value: prop.options[0], provenance: { source: 'synthetic', detail: 'first value of ' + prop.name } })
      } else {
        props.set(prop.name, resolveValue(prop))
      }
    }
    if (branch.discriminant) props.set(branch.discriminant.name, { value: branch.discriminant.value, provenance: { source: 'synthetic', detail: 'union member' } })
    if (children && (component.children.required || forwardsChildren)) props.set('children', children)
    if (ariaLabel) props.set('aria-label', ariaLabel)
    const key = discriminated && branch.discriminant ? stateKey(String(branch.discriminant.value)) || 'branch-' + (index + 1) : discriminated ? 'branch-' + (index + 1) : 'default'
    bases.push({ branch, props, key })
    drafts.push({
      key, origin: 'static', props, assert: [{ assert: 'mounts' }], evidence: [at(component)],
      description: discriminated ? `${component.name} as the ${JSON.stringify(branch.discriminant?.value ?? index + 1)} union member, required props only.`
        : `${component.name} with required props only, so the component's own defaults apply.`,
    })
  })
  if (fixture.length) {
    const truncated = component.branches.some(branch => branch.props.some(prop => prop.truncated && fixture.includes(prop.name)))
    return { kind: 'skip', record: {
      kind: 'frame', id: component.file + '#' + component.exported, file: component.file,
      reason: truncated ? 'fixture-truncated' : 'needs-fixture',
      detail: `No static value for ${[...new Set(fixture)].sort().join(', ')} (${truncated ? 'the type is recursive or too large to synthesize' : 'any, unknown or an unresolved type'}). Add a usage or a declared frame.`,
      evidence: [at(component)],
    } }
  }
  const base = bases[0]
  const withBase = (draft: Omit<Draft, 'props'> & { props?: Draft['props'] }, from = base): Draft => ({ ...draft, props: new Map([...from.props, ...(draft.props ?? [])]) })

  // Real usage composition.
  if (best) {
    const props: Draft['props'] = new Map()
    for (const [name, value] of Object.entries(best.attrs)) {
      if (value === 'callback' || name === 'key' || name === 'ref' || bound.has(name)) continue
      props.set(name, { value, provenance: { source: 'usage', ref: best.refs[name] ?? at(best) } })
    }
    if (best.children?.length && children) props.set('children', children)
    const branch = bases.find(item => item.branch.discriminant && props.get(item.branch.discriminant.name)?.value === item.branch.discriminant.value) ?? base
    drafts.push(withBase({
      key: 'usage', origin: 'usage', props, evidence: [at(best)],
      description: `${component.name} as ${best.file}:${best.line} renders it${best.complete ? '' : ' (dynamic attributes filled with synthetic values)'}.`,
      assert: [{ assert: 'mounts' }, { assert: 'visible' }],
    }, branch))
  } else if (forwardsChildren) {
    drafts.push(withBase({
      key: 'demo', origin: 'static', description: `${component.name} wrapping a labelled synthetic composition; no consumer was found.`,
      props: new Map([['children', children ?? { value: new Jsx(TEXT_NODE), provenance: { source: 'synthetic' } }]]),
      evidence: [at(component)], assert: [{ assert: 'mounts' }, iconLike ? { assert: 'role', role: 'img' } : { assert: 'text', text: SYNTHETIC_TEXT }],
    }))
  }
  if (forwardsChildren) {
    const props = new Map(base.props)
    if (component.children.required) props.set('children', { value: null, provenance: { source: 'synthetic', detail: 'edge case: no children' } })
    else props.delete('children')
    drafts.push({ key: 'empty', origin: 'static', props, description: `${component.name} with no children (edge case).`, evidence: [at(component)], assert: [{ assert: 'mounts' }] })
  }

  // Enum and boolean props, per union member; dependent booleans include their guard.
  const guardFor = (prop: string) => component.guards.find(guard => guard.after.includes(prop) && guard.prop !== prop)
  for (const item of bases) {
    for (const prop of item.branch.props) {
      if (prop.name === 'children' || bound.has(prop.name) || prop.name === item.branch.discriminant?.name || prop.inherited) continue
      const current = item.props.get(prop.name)?.value ?? component.defaults[prop.name]
      const values: (string | number | boolean)[] = prop.kind === 'enum' ? prop.options : prop.kind === 'boolean' ? [current === true ? false : true] : []
      for (const value of values) {
        if (value === current) continue
        const props: Draft['props'] = new Map([[prop.name, { value, provenance: { source: 'synthetic', detail: 'enumerated from the prop type' } }]])
        const guard = guardFor(prop.name)
        const guardValue = guard && (item.props.get(guard.prop)?.value ?? component.defaults[guard.prop] ?? false)
        if (guard && guardValue !== guard.pass && item.branch.props.some(p => p.name === guard.prop)) {
          props.set(guard.prop, { value: guard.pass, provenance: { source: 'synthetic', detail: `${prop.name} is used only when ${guard.prop} is ${guard.pass} (${component.file}:${guard.line})` } })
        }
        const name = typeof value === 'boolean' ? (value ? prop.name : 'no-' + prop.name) : String(value)
        const key = discriminated ? item.key + '-' + stateKey(name) : stateKey(typeof value === 'number' ? prop.name + '-' + value : name)
        drafts.push(withBase({
          key, origin: 'static', props, evidence: [at(component)],
          description: `${component.name} with ${prop.name}=${JSON.stringify(value)}${props.size > 1 ? ' and ' + [...props.keys()].filter(k => k !== prop.name).map(k => `${k}=${JSON.stringify(props.get(k)!.value)}`).join(', ') : ''}.`,
          assert: [{ assert: 'mounts' }, { assert: 'differs', from: item.key }],
        }, item))
      }
    }
  }

  // Local state reached by clicking: `setMode('list')`.
  for (const local of component.local) {
    for (const value of local.values) {
      const key = typeof value.value === 'string' ? stateKey(value.value) : stateKey(local.name)
      drafts.push(withBase({
        key, origin: 'static', evidence: [component.file + ':' + local.line],
        description: `${component.name} after clicking ${describe(value.step)} (${local.name} = ${JSON.stringify(value.value)}).`,
        steps: [{ action: 'click', target: locator(value.step) }],
        assert: [{ assert: 'mounts' }, value.expect ? { assert: 'text', text: value.expect } : { assert: 'differs', from: base.key }],
      }))
    }
  }

  // Fetch on mount: loading, error, empty, ready and a selection step.
  let readyNetwork: NetworkExpectation[] | undefined
  if (component.fetch) {
    const fetch = component.fetch
    const sites = fetchSites(fetch, input.index, deps)
    if (sites.length) {
      const expect = (respond: NetworkResponse) => sites.map(site => ({ match: { method: site.method, url: site.url ?? '*' }, respond, evidence: at(site) }))
      const evidence = [component.file + ':' + fetch.line]
      if (fetch.loading) drafts.push(withBase({
        key: 'loading', origin: 'static', evidence, network: expect('pending'),
        description: `${component.name} while ${sites[0].url ?? 'its request'} is pending.`,
        assert: [{ assert: 'mounts' }, fetch.loading.text ? { assert: 'text', text: fetch.loading.text } : { assert: 'visible' }],
      }))
      if (fetch.error) drafts.push(withBase({
        key: 'error', origin: 'static', evidence, network: expect('network-error'),
        description: `${component.name} when ${sites[0].url ?? 'its request'} fails.`,
        assert: [{ assert: 'mounts' }, fetch.error.role ? { assert: 'role', role: fetch.error.role } : fetch.error.text ? { assert: 'text', text: fetch.error.text } : { assert: 'visible' }],
      }))
      if (fetch.data) {
        const ready = toJson(fetch.data.ready)
        readyNetwork = expect({ status: 200, json: ready })
        if (fetch.data.empty !== undefined) drafts.push(withBase({
          key: 'empty', origin: 'static', evidence, network: expect({ status: 200, json: toJson(fetch.data.empty) }),
          description: `${component.name} when ${sites[0].url ?? 'its request'} returns no items.`,
          assert: [{ assert: 'mounts' }, fetch.emptyText ? { assert: 'text', text: fetch.emptyText } : { assert: 'visible' }],
        }))
        const first = firstItemText(fetch.data.ready, fetch.data.itemField)
        drafts.push(withBase({
          key: 'ready', origin: 'static', evidence, network: readyNetwork,
          description: `${component.name} with a synthetic response from ${sites[0].url ?? 'its request'}.`,
          assert: [{ assert: 'mounts' }, first ? { assert: 'text', text: first } : { assert: 'visible' }],
        }))
        if (fetch.select && first) {
          drafts.push(withBase({
            key: 'selected', origin: 'static', evidence, network: readyNetwork,
            description: `${component.name} after choosing "${first}".`,
            steps: [{ action: 'click', target: { role: 'button', name: first } }],
            assert: [{ assert: 'mounts' }, fetch.select.enables ? { assert: 'enabled', target: { role: 'button', name: fetch.select.enables } } : { assert: 'differs', from: 'ready' }],
          }))
        }
      }
    }
  }
  // Every scenario of a component with a recognised request answers it; the happy path by default.
  if (readyNetwork) for (const draft of drafts) draft.network ??= readyNetwork

  // Contexts the render tree reads and nothing inside it provides.
  for (const use of deps.contexts) {
    const context = index.contexts.get(use.id)
    const adapter = input.adapters.get(use.id)
    const entry: FrameContext = {
      id: use.id, name: context?.name ?? use.id.split('#')[1],
      providedBy: index.providedBy(component, use.id).map(item => `${item.file}:${item.line} (${item.via})`),
    }
    plan.requires.push('context:' + entry.name)
    plan.contexts.push(entry)
    if (!adapter || 'unmet' in adapter) {
      entry.unmet = adapter && 'unmet' in adapter ? adapter.unmet : 'no static value type'
      plan.findings.push({ code: 'context-unmet', detail: `${entry.name} (${use.file}:${use.line}) has no test adapter: ${entry.unmet}.` })
      continue
    }
    entry.adapter = adapter.module + '#' + adapter.export
    if (!context) continue
    const fallback = adapter.fallback
    for (const draft of drafts) {
      draft.contexts ??= new Map()
      draft.contexts.set(use.id, { value: fallback.value, provenance: fallback.provenance })
    }
    const multiple = deps.contexts.length > 1
    for (const scenario of context.scenarios) {
      const key = multiple ? stateKey(entry.name.replace(/Context$/, '')) + '-' + scenario.key : scenario.key
      const contexts = new Map(drafts[0].contexts)
      contexts.set(use.id, { value: scenario.value, provenance: { source: 'synthetic', detail: 'derived from the context value type', ref: at(context) } })
      drafts.push(withBase({
        key, origin: 'context', contexts, evidence: [at(context), use.file + ':' + use.line], network: readyNetwork,
        description: scenario.description, assert: [{ assert: 'mounts' }],
      }))
    }
  }

  // --- Merge identical scenarios, then attach candidates and proposals -----------------
  const merged = new Map<string, Draft & { aliases: string[] }>()
  const byHash = new Map<string, string>()
  for (const draft of drafts) {
    const canonical = hashOf({
      props: [...draft.props].map(([key, value]) => [key, toJson(value.value), value.value instanceof Jsx ? value.value.node : null]).sort(),
      contexts: [...(draft.contexts ?? [])].map(([key, value]) => [key, toJson(value.value)]).sort(),
      network: draft.network ?? [], steps: draft.steps ?? [],
    })
    const existing = byHash.get(canonical)
    if (existing) {
      const kept = merged.get(existing)!
      // A named state is clearer than `default`, and a context or network state than `usage`.
      const rename = existing === 'default' ? draft.key !== 'default' : existing === 'usage' && (draft.origin === 'context' || Boolean(draft.network?.length))
      if (rename && !merged.has(draft.key)) {
        merged.delete(existing)
        const renamed = { ...kept, key: draft.key, description: draft.description, origin: draft.origin, assert: draft.assert, aliases: [...kept.aliases, existing] }
        const entries = [...merged]
        merged.clear()
        merged.set(draft.key, renamed)
        for (const [key, value] of entries) merged.set(key, value)
        byHash.set(canonical, draft.key)
      } else if (draft.key !== existing && !kept.aliases.includes(draft.key)) kept.aliases.push(draft.key)
      continue
    }
    let key = draft.key
    for (let n = 2; merged.has(key) || key === '__proto__'; n++) key = draft.key + '-' + n
    byHash.set(canonical, key)
    merged.set(key, { ...draft, key, aliases: [] })
  }

  const keys = new Set(merged.keys())
  const aliases = new Map([...merged.values()].flatMap(item => item.aliases.map(alias => [alias, item.key] as const)))
  for (const proposal of input.proposed) {
    const label = proposal.evidence.map(item => item.label.match(/^(\w[\w-]*)=(.+)$/)).find(Boolean)
    const target = keys.has(proposal.key) ? proposal.key : aliases.get(proposal.key)
      ?? (label ? [...merged.values()].find(item => item.props.get(label[1]) && String(item.props.get(label[1])!.value) === label[2])?.key : undefined)
    const evidence = proposal.evidence.map(item => item.file + ':' + item.line)
    if (target) {
      const item = merged.get(target)!
      item.description = proposal.description
      if (target !== proposal.key) item.aliases.push(proposal.key)
      continue
    }
    plan.unrealized.push({ key: proposal.key, origin: 'model', evidence, reason: 'No props, context, network response or interaction step reaches the cited evidence statically.' })
  }
  const realized = new Set([...merged.values()].flatMap(item => [item.key, ...item.aliases]))
  const props = new Set(component.branches.flatMap(branch => branch.props.map(prop => prop.name)))
  const ownedByFetch = new Set([component.fetch?.loading?.name, component.fetch?.error?.name, component.fetch?.data?.name, component.fetch?.select?.name].filter(Boolean))
  const seen = new Set<string>()
  for (const candidate of input.candidates) {
    if (candidate.component && candidate.component !== component.name && !(component.exported === 'default' && candidate.component === 'default')) continue
    if (candidate.subject === 'data' || candidate.axis === 'render' || seen.has(candidate.id)) continue
    seen.add(candidate.id)
    const root = candidate.axis.split('.')[0]
    const covered = realized.has(candidate.id) || realized.has(stateKey(String(candidate.value)))
      || (candidate.subject === 'prop' && props.has(root))
      || (candidate.subject === 'state' && (ownedByFetch.has(root) || component.local.some(local => local.name === root)))
      || (candidate.subject === 'context' && plan.contexts.some(context => context.adapter))
      || bound.has(root) || plan.axes.includes(root) || plan.axes.includes(candidate.axis)
    if (covered) continue
    plan.unrealized.push({
      key: candidate.id, origin: 'static', evidence: candidate.evidence.map(item => item.file + ':' + item.line),
      reason: candidate.subject === 'state' ? `${candidate.axis} changes only through effects or handlers Atelier could not map to a click`
        : candidate.subject === 'context' ? `${candidate.axis} comes from a context or hook without a test adapter`
          : `${candidate.axis} is derived inside the component; no prop, context or response sets it`,
    })
  }

  plan.scenarios = [...merged.values()].map(draft => {
    const scenario: Scenario = {
      key: draft.key, description: draft.description, origin: draft.origin,
      props: Object.fromEntries([...draft.props].map(([name, item]) => [name, { value: toJson(item.value), ...item.provenance }])),
      ...(draft.contexts?.size ? { context: Object.fromEntries([...draft.contexts].map(([name, item]) => [name, {
        value: toJson(item.value), ...item.provenance, adapter: plan.contexts.find(context => context.id === name)?.adapter ?? '',
      }])) } : {}),
      network: draft.network ?? [], steps: draft.steps ?? [], assert: draft.assert, evidence: [...new Set(draft.evidence)],
      ...(draft.aliases.length ? { aliases: draft.aliases } : {}),
    }
    return {
      scenario,
      props: new Map([...draft.props].map(([name, item]) => [name, item.value])),
      contexts: new Map([...(draft.contexts ?? [])].map(([name, item]) => [name, item.value])),
    }
  })
  plan.requires.sort()
  return { kind: 'frame', plan }
}

function fetchSites(fetch: FetchPattern, index: ProjectIndex, deps: RuntimeDeps): NetworkSite[] {
  if (fetch.sites.length) return fetch.sites
  const reached = new Set(fetch.calls.flatMap(call => [...index.closure(call).keys()]))
  return deps.network.filter(site => [...reached].some(id => index.decls.get(id)?.network.includes(site)))
}

function firstItemText(ready: Lit, field?: string): string | undefined {
  let list: Lit = ready
  while (isPlainObject(list) && Object.keys(list).length === 1) list = Object.values(list)[0]
  if (!Array.isArray(list) || !list.length) return undefined
  const item = list[0]
  if (field && isPlainObject(item)) return textOf(item[field])
  return textOf(item)
}

function locator(target: Target): Locator {
  return target.role ? { role: target.role, ...(target.name ? { name: target.name } : {}) } : { text: target.text ?? '' }
}

function describe(target: Target) {
  return target.role ? `the ${target.role}${target.name ? ` "${target.name}"` : ''}` : `"${target.text ?? ''}"`
}

