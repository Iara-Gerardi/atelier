import { cp, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { generateAtelierText } from '../provider'
import { runAtelierInit, type InitResult } from './run'
import { typecheckGenerated } from './emit'
import type { FrameRecord } from './previews'

vi.mock('../provider', () => ({
  ensureApiKeyPresent: vi.fn(),
  hasAiConsent: vi.fn(() => true),
  resolveAiConfig: vi.fn(() => ({ provider: 'gateway', model: 'openai/gpt-5.5' })),
  generateAtelierText: vi.fn(),
}))

const repo = path.resolve(__dirname, '../../..')
const fixture = path.join(repo, 'test/fixtures/projects/discovery-app')
const roots: string[] = []

/** Copy the fixture to a temporary directory that resolves the repository's React and Next types. */
async function project(edit?: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'atelier-generate-'))
  roots.push(root)
  await cp(fixture, root, { recursive: true })
  await symlink(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  await edit?.(root)
  return root
}

function frames(result: InitResult) {
  return Object.entries(result.previews!.frames).map(([file, record]) => ({ file, ...record }))
}

function frame(result: InitResult, name: string): FrameRecord & { file: string } {
  const found = frames(result).find(item => item.name === name)
  if (!found) throw new Error('No frame ' + name + ' in ' + frames(result).map(item => item.name).join(', '))
  return found
}

const keys = (record: FrameRecord) => record.scenarios.map(item => item.key)
const text = (root: string, record: { file: string }) => readFileSync(path.join(root, 'atelier', record.file), 'utf8')

afterAll(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('generated frames for the discovery-app fixture', () => {
  let root: string
  let result: InitResult
  beforeAll(async () => {
    root = await project()
    result = await runAtelierInit({ rootDir: root, staticOnly: true })
  }, 120_000)

  test('B2: async and server-only render trees are skipped with a reason and chain, not emitted', () => {
    const skipped = result.previews!.skipped
    expect(skipped).toContainEqual(expect.objectContaining({
      file: 'app/[locale]/view/[token]/page.tsx', reason: 'server-only',
      chain: expect.arrayContaining(['components/PublicCanvas.tsx#PublicCanvas (async)']),
    }))
    expect(skipped).toContainEqual(expect.objectContaining({ file: 'components/ExpClosing.tsx', reason: 'server-only',
      chain: ['components/ExpClosing.tsx#ExpClosing', 'components/LandingClosing.tsx#LandingClosing (async)'] }))
    expect(skipped).toContainEqual(expect.objectContaining({ file: 'components/CookieBanner.tsx', reason: 'server-only',
      detail: expect.stringContaining('next/headers') }))
    expect(skipped).toContainEqual(expect.objectContaining({ file: 'app/canvas/[id]/page.tsx', reason: 'async-component' }))
    for (const record of frames(result)) {
      expect(text(root, record)).not.toMatch(/PublicCanvas|ExpClosing|CookieBanner|LandingClosing|view\/\[token\]/)
    }
    expect(frame(result, 'ChannelImportDialog')).toMatchObject({ requires: ['network'], network: ['components/ChannelImportDialog.tsx:9'] })
  })

  test('B3: a fetch-on-mount dialog gets network scenarios, a selection step and assertions', () => {
    const dialog = frame(result, 'ChannelImportDialog')
    expect(keys(dialog)).toEqual(expect.arrayContaining(['loading', 'error', 'empty', 'ready', 'selected']))
    const byKey = Object.fromEntries(dialog.scenarios.map(item => [item.key, item]))
    for (const scenario of dialog.scenarios) {
      expect(scenario.network[0].match).toEqual({ method: 'GET', url: '/api/channels' })
      expect(scenario.assert.length).toBeGreaterThan(0)
    }
    expect(byKey.loading).toMatchObject({ network: [{ respond: 'pending' }], assert: expect.arrayContaining([{ assert: 'text', text: 'Loading…' }]) })
    expect(byKey.error).toMatchObject({ network: [{ respond: 'network-error' }], assert: expect.arrayContaining([{ assert: 'role', role: 'alert' }]) })
    expect(byKey.empty).toMatchObject({ network: [{ respond: { status: 200, json: [] } }], assert: expect.arrayContaining([{ assert: 'text', text: 'No channels' }]) })
    expect(byKey.selected.steps).toEqual([{ action: 'click', target: { role: 'button', name: 'Sample title 1' } }])
    expect(byKey.selected.assert).toContainEqual({ assert: 'enabled', target: { role: 'button', name: 'Create canvas' } })
    const picker = frame(result, 'TemplatePicker')
    expect(picker.scenarios.find(item => item.key === 'list')).toMatchObject({
      steps: [{ action: 'click', target: { role: 'button', name: 'List' } }],
      assert: expect.arrayContaining([{ assert: 'text', text: 'List' }]),
    })
  })

  test('B4: compositions come from real consumers; icon buttons keep their SVG and accessible name', () => {
    const panel = frame(result, 'FloatingPanel')
    expect(keys(panel)).toEqual(expect.arrayContaining(['usage', 'empty']))
    const usage = panel.scenarios.find(item => item.key === 'usage')!
    expect(usage.props.children).toMatchObject({ source: 'usage', ref: 'components/Toolbar.tsx:4' })
    expect(usage.props.className).toMatchObject({ value: 'p-2 w-64', source: 'usage' })
    expect(text(root, panel)).toContain('<FloatingIconButton size="sm" aria-label="Undo"><svg')
    expect(panel.scenarios.find(item => item.key === 'empty')!.props.children).toBeUndefined()
    const button = frame(result, 'FloatingIconButton')
    for (const scenario of button.scenarios) {
      expect(scenario.props['aria-label']).toMatchObject({ value: 'Undo', ref: 'components/Toolbar.tsx:5' })
      if (scenario.key !== 'empty') expect(scenario.props.children).toMatchObject({ value: { $jsx: 'svg' }, source: 'usage' })
    }
    expect(text(root, button)).not.toContain('Floating Icon Button')
  })

  test('B5: media comes from usages and public/, never from # or Sample strings', () => {
    expect(frame(result, 'ProgressiveImage').scenarios[0].props.src).toMatchObject({ value: '/images/hero.jpg', source: 'usage' })
    expect(frame(result, 'FeatureVideo').scenarios[0].props.basePath).toMatchObject({ value: '/landing-demos/en/board', source: 'usage', ref: 'components/Hero.tsx:4' })
    const gallery = frame(result, 'Gallery').scenarios[0].props
    expect(gallery.basePath).toMatchObject({ value: '/landing-demos/en/board', source: 'public' })
    expect(gallery.videoSrc.value).toBe('/atelier/placeholders/video.mp4')
    const media = /(?:src|url|href|image|poster|thumb|avatar|basePath)/i
    const visit = (value: unknown, key: string): void => {
      if (typeof value === 'string' && media.test(key)) expect(value, key).not.toMatch(/^(?:#|Sample\b|undefined$)/)
      if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) visit(v, Array.isArray(value) ? key : k)
    }
    for (const record of frames(result)) for (const scenario of record.scenarios) for (const [name, prop] of Object.entries(scenario.props)) visit(prop.value, name)
    for (const record of frames(result)) expect(text(root, record)).not.toContain('undefined')
    expect(existsSync(path.join(root, 'atelier/placeholders/image.svg'))).toBe(true)
    expect(result.previews!.skipped).toContainEqual(expect.objectContaining({ id: 'components/Gallery.tsx#Loose', reason: 'needs-fixture' }))
  })

  test('B6: union members get only their own props, checked with satisfies; dependent booleans are combined', () => {
    const notice = frame(result, 'Notice')
    expect(keys(notice)).toEqual(['link', 'action'])
    expect(Object.keys(notice.scenarios[0].props).sort()).toEqual(['href', 'kind', 'label'])
    expect(Object.keys(notice.scenarios[1].props).sort()).toEqual(['cta', 'kind', 'onAction'])
    for (const record of frames(result)) {
      expect(text(root, record)).not.toContain('as unknown as')
      expect(text(root, record)).toContain('satisfies Props')
    }
    const video = frame(result, 'FeatureVideo').scenarios
    expect(video.some(item => item.props.showVideo?.value === true && item.props.play?.value === true)).toBe(true)
    // BadgeRow passes a value the type no longer allows: that state is dropped with the diagnostic.
    expect(result.previews!.skipped).toContainEqual(expect.objectContaining({ kind: 'state', id: 'Badge/usage', reason: 'type-error', detail: expect.stringContaining('"loud"') }))
    expect(keys(frame(result, 'Badge'))).toEqual(['calm', 'warm'])
  })

  test('B7: providers and controllers without UI leave the visual catalog', () => {
    const names = frames(result).map(item => item.name)
    expect(names).not.toContain('AuthProvider')
    expect(names).not.toContain('AnalyticsProvider')
    expect(result.previews!.nonVisual).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'components/AnalyticsProvider.tsx', kind: 'provider', network: ['components/AnalyticsProvider.tsx:4'] }),
      expect.objectContaining({ file: 'context/AuthContext.tsx', kind: 'provider', provides: ['context/AuthContext.tsx#AuthContext'] }),
    ]))
  })

  test('B9: context read through a hook gets a typed test adapter and scenarios; layouts are recorded', async () => {
    const feed = frame(result, 'Feed')
    expect(keys(feed)).toEqual(['loading', 'anonymous', 'authenticated'])
    expect(feed.requires).toEqual(['context:AuthContext'])
    expect(feed.contexts).toEqual([expect.objectContaining({
      id: 'context/AuthContext.tsx#AuthContext', providedBy: ['app/layout.tsx:2 (AuthProvider)'],
      adapter: 'atelier/mocks/context/AuthContext.tsx#AtelierAuthContext',
    })])
    const contexts = feed.scenarios.map(item => item.context!['context/AuthContext.tsx#AuthContext'].value)
    expect(contexts).toEqual([{ user: null, loading: true }, { user: null, loading: false }, { user: { name: 'Sample name' }, loading: false }])
    expect(text(root, feed)).toContain('<AtelierAuthContext value={{ user: null, loading: false }}>')
    const mirror = await readFile(path.join(root, 'atelier/mocks/context/AuthContext.tsx'), 'utf8')
    expect(mirror).toContain('import type * as Real from "../../../context/AuthContext"')
    expect(mirror).not.toMatch(/process\.env|fetch\(/)
    const graph = JSON.parse(await readFile(path.join(root, 'atelier/generated/graph.json'), 'utf8'))
    expect(graph.findings.filter((item: { severity: string }) => item.severity === 'error')).toEqual([])
  })

  test('B10: the default state passes required props only, and no two states are identical', () => {
    const brand = frame(result, 'BrandStudies')
    expect(brand.scenarios[0]).toMatchObject({ key: 'default', props: {} })
    expect(text(root, brand)).toContain('const state0 = {} satisfies Props')
    for (const record of frames(result)) {
      const hashes = record.scenarios.map(item => JSON.stringify([item.props, item.context, item.network, item.steps]))
      expect(new Set(hashes).size, record.name).toBe(hashes.length)
    }
    expect(keys(frame(result, 'StatusPill'))).toEqual(['default', 'busy', 'error', 'is-loading'])
  })

  test('B11: coherent data in page.dev.tsx is reused with provenance, without evaluating code', () => {
    const hero = frame(result, 'HeroMotion').scenarios.find(item => item.key === 'usage')!
    expect(hero.props.agentPaths).toEqual({ value: [[{ x: 1, y: 2 }, { x: 3, y: 4 }]], source: 'usage', ref: 'app/exp/hero/page.dev.tsx:2' })
    expect(hero.props.returnPaths).toEqual({ value: { a: [{ x: 0, y: 0 }] }, source: 'usage', ref: 'app/exp/hero/page.dev.tsx:3' })
  })

  test('B19: candidates are scoped per component, and unmapped ones are reported as unrealized', () => {
    const multi = result.states.definitions.find(item => item.file === 'components/MultiExport.tsx')!
    expect(multi.candidates.filter(item => item.axis === 'mode').map(item => (item as { component?: string }).component)).toEqual(['TemplatePicker', 'TemplatePicker'])
    expect(keys(frame(result, 'TemplateCard'))).toEqual(['default'])
    // `theme === 'dark'` is read through the theme axis now (B8), so it is not an unrealized state.
    const theme = result.states.definitions.find(item => item.file === 'components/ThemeBadge.tsx') as { unrealized?: { key: string; reason: string }[] }
    expect(theme.unrealized ?? []).not.toContainEqual(expect.objectContaining({ key: 'dark' }))
  })

  test('generated frames and adapters type-check against the project', () => {
    const files = new Map([...result.previews!.files.filter(file => file.endsWith('.tsx')).map(file => {
      const absolute = path.join(root, 'atelier', file)
      return [absolute, readFileSync(absolute, 'utf8')] as const
    })])
    const checked = typecheckGenerated(root, files)
    expect(checked.unavailable).toBeUndefined()
    expect([...checked.diagnostics]).toEqual([])
  })

  test('reruns are byte-identical and keep edited previews', async () => {
    const before = new Map(result.previews!.files.map(file => [file, readFileSync(path.join(root, 'atelier', file))]))
    const notice = path.join(root, 'atelier', frame(result, 'Notice').file)
    await writeFile(notice, readFileSync(notice, 'utf8') + '// edited\n')
    const again = await runAtelierInit({ rootDir: root, staticOnly: true, refresh: true })
    for (const [file, bytes] of before) {
      if (path.join(root, 'atelier', file) === notice) continue
      expect(readFileSync(path.join(root, 'atelier', file)).equals(bytes), file).toBe(true)
    }
    expect(readFileSync(notice, 'utf8')).toContain('// edited')
    expect(frames(again).map(item => item.name)).not.toContain('Notice')
  }, 120_000)
})

test('B4/B5: without consumers, primitives get a labelled demo and media falls back to public/', async () => {
  const root = await project(async dir => {
    await unlink(path.join(dir, 'components/Toolbar.tsx'))
    await unlink(path.join(dir, 'components/Hero.tsx'))
  })
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  const panel = frame(result, 'FloatingPanel')
  expect(keys(panel)).toEqual(expect.arrayContaining(['demo', 'empty']))
  expect(text(root, panel)).toContain('data-atelier-synthetic="children"')
  const button = frame(result, 'FloatingIconButton')
  expect(button.scenarios[0].props['aria-label']).toMatchObject({ value: 'Synthetic icon', source: 'synthetic' })
  expect(text(root, button)).toContain('data-atelier-synthetic="icon"')
  expect(frame(result, 'FeatureVideo').scenarios[0].props.basePath).toMatchObject({
    value: '/landing-demos/en/board', source: 'public', ref: 'public/landing-demos/en/board-desktop.jpg',
  })
}, 120_000)

test('B3: model proposals enter the scenario set or are kept as unrealized with a reason', async () => {
  const root = await project()
  vi.mocked(generateAtelierText).mockImplementation(async ({ prompt }) => {
    if (!prompt.includes('Define additional reproducible')) return '[]'
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { index: number; file: string }[]
    const dialog = context.find(item => item.file === 'components/ChannelImportDialog.tsx')!.index
    return JSON.stringify([
      { frame: dialog, key: 'loading', description: 'Channels are still loading.', evidence: [0] },
      { frame: dialog, key: 'offline', description: 'The browser is offline.', evidence: [0] },
    ])
  })
  const result = await runAtelierInit({ rootDir: root })
  const dialog = frame(result, 'ChannelImportDialog')
  expect(dialog.scenarios.find(item => item.key === 'loading')!.description).toBe('Channels are still loading.')
  const definition = result.states.definitions.find(item => item.file === 'components/ChannelImportDialog.tsx') as { unrealized?: { key: string; origin: string; reason: string }[] }
  expect(definition.unrealized).toContainEqual(expect.objectContaining({ key: 'offline', origin: 'model', reason: expect.any(String) }))
  vi.mocked(generateAtelierText).mockReset()
}, 120_000)

test('B15: the in-memory legacy fixture rewrite is gone', () => {
  expect(existsSync(path.join(repo, 'ai/tools/project-init/preview-plugin.ts'))).toBe(false)
  expect(readFileSync(path.join(repo, 'vite.atelier.config.ts'), 'utf8')).not.toMatch(/legacyFixtures|preview-plugin/)
})
