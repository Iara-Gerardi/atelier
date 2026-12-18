import { cp, mkdtemp, readFile, rm, symlink, writeFile, mkdir, readdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { runAtelierInit, type InitResult } from './run'
import { runProjectScan } from '../project-graph/run'
import { matchRoute, normalizeLink } from './evidence'
import { staticFlows } from './flows'
import { sceneFileStem } from './scenes'
import { runGenerateFrame } from '../frame-generator'

const repo = path.resolve(__dirname, '../../..')
const fixture = path.join(repo, 'test/fixtures/projects/discovery-app')
const roots: string[] = []

async function project() {
  const root = await mkdtemp(path.join(tmpdir(), 'atelier-discovery-'))
  roots.push(root)
  await cp(fixture, root, { recursive: true })
  await symlink(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  return root
}

afterAll(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const frameText = (root: string, result: InitResult, name: string) => {
  const [file] = Object.entries(result.previews!.frames).find(([, record]) => record.name === name) ?? []
  if (!file) throw new Error('No frame ' + name)
  return readFileSync(path.join(root, 'atelier', file), 'utf8')
}
const metaOf = (text: string) => JSON.parse(/^export const meta = (\{.*\})$/m.exec(text)![1])

describe('discovery of the discovery-app fixture', () => {
  let root: string
  let result: InitResult
  beforeAll(async () => {
    root = await project()
    result = await runAtelierInit({ rootDir: root, staticOnly: true })
  }, 120_000)

  test('B8: proposes and promotes locale and theme from typed sources; auth stays per-frame', () => {
    const axes = Object.fromEntries(result.variants.candidates.map(axis => [axis.key, axis]))
    expect(axes.locale).toMatchObject({ status: 'promoted', values: ['en', 'es'], default: 'en', adapters: ['prop', 'route-param'] })
    expect(axes.locale.sources.map(source => source.kind)).toEqual(['messages', 'prop-union', 'route-segment'])
    expect(axes.theme).toMatchObject({ status: 'promoted', values: ['light', 'dark'], default: 'light', adapters: ['hook-mirror'], hooks: ['lib/theme.ts#useTheme'], consumers: ['components/LocaleCard.tsx', 'components/ThemeBadge.tsx'] })
    expect(axes.auth).toMatchObject({ status: 'proposed', reason: 'context-scenarios' })
    expect(result.previews!.skipped).toContainEqual(expect.objectContaining({ kind: 'axis', id: 'auth', reason: 'context-scenarios' }))
    const variants = readFileSync(path.join(root, 'atelier/variants.ts'), 'utf8')
    expect(variants).toContain('"locale"')
    expect(readFileSync(path.join(root, 'atelier/atelier-env.d.ts'), 'utf8')).toContain("declare module '@iaragerardi/atelier/types'")
  })

  test('B8: frames subscribe by prop, hook dependency and route segment; locale is never a state', () => {
    const card = frameText(root, result, 'LocaleCard')
    expect(metaOf(card).variants).toEqual(['locale', 'theme'])
    expect(card).toContain('"locale": variants["locale"]')
    expect(Object.keys(result.previews!.frames).map(file => result.previews!.frames[file]).find(item => item.name === 'LocaleCard')!.scenarios.map(item => item.key))
      .not.toEqual(expect.arrayContaining(['en', 'es']))
    expect(metaOf(frameText(root, result, 'ThemeBadge')).variants).toEqual(['theme'])
    expect(metaOf(frameText(root, result, 'VerifyEmailPage'))).toMatchObject({ variants: ['locale'], route: { pattern: '/[locale]/verify-email' } })
    expect(metaOf(frameText(root, result, 'HomePage')).variants).toEqual([])
  })

  test('B8: the theme hook is replaced by a mirror that reads the VariantBar value through providers.tsx', () => {
    const mirror = readFileSync(path.join(root, 'atelier/mocks/lib/theme.tsx'), 'utf8')
    expect(mirror).toContain('export const useTheme: typeof Real.useTheme = () => useAtelierAxis("theme")')
    expect(readFileSync(path.join(root, 'atelier/providers.tsx'), 'utf8')).toContain('<AtelierAxes values={variants}>')
    expect(result.previews!.adapters['mocks/lib/theme.tsx']).toEqual({ kind: 'hook-mirror', adapts: ['theme'] })
  })

  test('B13: transitions keep the raw literal and match locale prefixes, dynamic segments and redirects', () => {
    const transitions = result.scenes.transitions
    expect(transitions).toContainEqual(expect.objectContaining({ from: '/', to: '/canvas/[id]', raw: '/canvas/1', trigger: 'Click "Canvas"' }))
    expect(transitions).toContainEqual(expect.objectContaining({ from: '/verify-email', to: '/login', raw: '/en/login', href: '/en/login', locale: 'en', trigger: 'Click "Back to login"' }))
    expect(transitions).toContainEqual(expect.objectContaining({ from: '/login', to: '/canvas', trigger: 'Submit form', kind: 'router' }))
    expect(transitions).toContainEqual(expect.objectContaining({ from: '/about', to: '/login', raw: '/settings', via: ['/settings'] }))
  })

  test('B13/B14: scenes are chained flows whose outcomes carry real hrefs, triggers and locale', async () => {
    const scenes = Object.values(result.previews!.scenes)
    expect(scenes.map(scene => scene.name)).toContain('/ → /login → /canvas')
    const [file] = Object.entries(result.previews!.scenes).find(([, scene]) => scene.name.startsWith('/verify-email'))!
    const text = readFileSync(path.join(root, 'atelier', file), 'utf8')
    const scene = JSON.parse(text.slice(text.indexOf('export default ') + 'export default '.length))
    expect(scene.nodes.step0.outcomes[0]).toMatchObject({ frame: 'LoginPage', href: '/en/login', trigger: 'Click "Back to login"', set: { locale: 'en' }, default: true })
    expect(scene.nodes.step1.outcomes[0]).toMatchObject({ frame: 'CanvasPage', trigger: 'Submit form' })
  })

  test('B12: every omission carries a structured reason', () => {
    const skipped = result.previews!.skipped
    const reason = (id: string) => skipped.find(item => item.id === id)?.reason
    expect(reason('app/canvas/[id]/page.tsx#default')).toBe('async-component')
    expect(reason('/canvas/[id] → /login')).toBe('missing-step-frame')
    expect(reason('/settings')).toBe('redirect-only-route')
    expect(reason('/guest → /docs/${slug}')).toBe('dynamic-target-unmatched')
    expect(skipped.filter(item => item.reason === 'server-only').map(item => item.id).sort()).toEqual([
      'app/[locale]/view/[token]/page.tsx#default', 'components/CookieBanner.tsx#CookieBanner', 'components/ExpClosing.tsx#ExpClosing',
    ])
    for (const item of skipped) expect(item.detail.length).toBeGreaterThan(0)
  })

  test('the generated project scans without errors', async () => {
    const graph = JSON.parse(await readFile(path.join(root, 'atelier/generated/graph.json'), 'utf8'))
    expect(graph.findings.filter((finding: { severity: string }) => finding.severity === 'error')).toEqual([])
    expect(graph.variants).toEqual({ locale: { values: ['en', 'es'], default: 'en' }, theme: { values: ['light', 'dark'], default: 'light' } })
  })

  test('B22: init.json records the generator, inputs and per-file provenance; scan reports staleness', async () => {
    const init = JSON.parse(await readFile(path.join(root, 'atelier/generated/init.json'), 'utf8')) as InitResult
    expect(init.generator).toEqual({ version: expect.any(String), sourceHash: expect.stringMatching(/^[0-9a-f]{16}$/) })
    expect(init.inputFiles['components/Badge.tsx']).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.values(init.previews!.scenes)[0]).toMatchObject({ origin: 'static', transitions: expect.arrayContaining([expect.objectContaining({ evidence: expect.stringMatching(/:\d+$/) })]) })
    expect((await runProjectScan({ rootDir: root, check: true })).report.init).toMatchObject({ stale: false, changedFiles: [] })
    const badge = path.join(root, 'components/Badge.tsx')
    await writeFile(badge, readFileSync(badge, 'utf8') + '\n// changed\n')
    const { report } = await runProjectScan({ rootDir: root, check: true })
    expect(report.init).toMatchObject({ stale: true, changedFiles: ['components/Badge.tsx'] })
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'stale-init', severity: 'info' }))
  })
})

test('B16: gen-frame on a page outside components/ yields the same states as init, and writes nothing in preview', async () => {
  const root = await project()
  const init = await runAtelierInit({ rootDir: root, staticOnly: true })
  const login = Object.values(init.previews!.frames).find(record => record.name === 'LoginPage')!
  const generated = await runGenerateFrame({ componentPath: 'app/login/page.tsx' }, { rootDir: root })
  expect(generated.files.map(file => file.path)).toEqual(['atelier/frames/LoginPage.frame.tsx'])
  const keys = [...generated.files[0].text.matchAll(/^  "([\w-]+)": \{ description/gm)].map(match => match[1])
  expect(keys).toEqual(login.scenarios.map(item => item.key))
  expect(metaOf(generated.files[0].text)).toMatchObject({ name: 'LoginPage', route: { pattern: '/login' } })
  await expect(readFile(path.join(root, 'atelier/frames/LoginPage.frame.tsx'))).rejects.toThrow()
}, 120_000)

describe('B21: rerun semantics', () => {
  test('a new component with the same name never renames the existing frame', async () => {
    const root = await project()
    const first = await runAtelierInit({ rootDir: root, staticOnly: true })
    const badge = Object.entries(first.previews!.frames).find(([, record]) => record.name === 'Badge')![0]
    await mkdir(path.join(root, 'components/a'), { recursive: true })
    await writeFile(path.join(root, 'components/a/Badge.tsx'), "export function Badge({ label }: { label: string }) { return <b>{label}</b> }")
    const second = await runAtelierInit({ rootDir: root, staticOnly: true })
    expect(second.previews!.frames[badge].name).toBe('Badge')
    expect(Object.values(second.previews!.frames).map(record => record.name)).toContain('a/Badge')
    // C19: files are named after their frames, so the spec and diffs are readable, and they do not move.
    expect(badge).toBe('frames/auto/Badge.frame.tsx')
    expect(Object.keys(second.previews!.frames)).toEqual(expect.arrayContaining(['frames/auto/Badge.frame.tsx', 'frames/auto/a/Badge.frame.tsx', 'frames/auto/VerifyEmailPage.frame.tsx']))
    expect(Object.keys(second.previews!.frames).every(file => /^frames\/auto\/[\w/-]+\.frame\.tsx$/.test(file))).toBe(true)
    expect(readFileSync(path.join(root, 'atelier', badge), 'utf8').split('\n')[1]).toBe('// Preview of components/Badge.tsx#Badge')
    expect(Object.keys(second.previews!.scenes)).toContain('scenes/auto/home-login-canvas.scene.tsx')
    // Scan output stays out of git without touching the project's own .gitignore.
    expect(readFileSync(path.join(root, 'atelier/.gitignore'), 'utf8')).toMatch(/^generated\/$[\s\S]*^coverage\/$/m)
    const files = await readdir(path.join(root, 'atelier/frames/auto'), { recursive: true })
    expect(files.filter(file => /[0-9a-f]{12}\.frame\.tsx$/.test(file))).toEqual([])
  }, 120_000)

  test('a conflicting user-owned file at a generated path aborts before anything changes', async () => {
    const root = await project()
    const first = await runAtelierInit({ rootDir: root, staticOnly: true })
    const auto = path.join(root, 'atelier/frames/auto')
    const target = Object.keys(first.previews!.frames).find(file => first.previews!.frames[file].name === 'Notice')!
    // A hand-written file whose meta is dynamic does not register as a frame, so Notice is generated again at the same path.
    await writeFile(path.join(root, 'atelier', target), 'const name = "Notice"\nexport const meta = { name, category: "Mine" }\nexport default {}\n')
    await writeFile(path.join(root, 'components/StatusPill.tsx'), readFileSync(path.join(root, 'components/StatusPill.tsx'), 'utf8') + '\n')
    const before = new Map(await Promise.all((await readdir(auto)).map(async file => [file, await readFile(path.join(auto, file), 'utf8')] as const)))
    await expect(runAtelierInit({ rootDir: root, staticOnly: true })).rejects.toThrow(/is yours/)
    const after = new Map(await Promise.all((await readdir(auto)).map(async file => [file, await readFile(path.join(auto, file), 'utf8')] as const)))
    expect(after).toEqual(before)
  }, 120_000)

  test('an edited generated frame is marked as yours; a different generator version reruns discovery', async () => {
    const root = await project()
    const first = await runAtelierInit({ rootDir: root, staticOnly: true })
    const target = path.join(root, 'atelier', Object.keys(first.previews!.frames).find(file => first.previews!.frames[file].name === 'Notice')!)
    await writeFile(target, readFileSync(target, 'utf8') + '// edited\n')
    const messages: string[] = []
    await runAtelierInit({ rootDir: root, staticOnly: true, progress: message => messages.push(message) })
    expect(readFileSync(target, 'utf8').split('\n')[0]).toBe('// Owned by you (was generated by atelier init). Init no longer changes this file.')
    expect(readFileSync(target, 'utf8')).toContain('// edited')
    // Same sources, older generator: the cache is not reused.
    const output = path.join(root, 'atelier/generated/init.json')
    const init = JSON.parse(readFileSync(output, 'utf8'))
    init.generator.sourceHash = '0000000000000000'
    await writeFile(output, JSON.stringify(init))
    messages.length = 0
    await runAtelierInit({ rootDir: root, staticOnly: true, progress: message => messages.push(message) })
    expect(messages.some(message => message.startsWith('Reusing discovery'))).toBe(false)
    messages.length = 0
    await runAtelierInit({ rootDir: root, staticOnly: true, progress: message => messages.push(message) })
    expect(messages.some(message => message.startsWith('Reusing discovery'))).toBe(true)
  }, 120_000)
})

test('scene file names are readable (C19)', () => {
  expect(sceneFileStem('/ → /login → /canvas')).toBe('home-login-canvas')
  expect(sceneFileStem('/canvas/[id] → /docs/[...slug]')).toBe('canvas-id-docs-slug')
  expect(sceneFileStem('Sign up & verify')).toBe('sign-up-verify')
  expect(sceneFileStem('→')).toBe('scene')
})

describe('route matching and flows', () => {
  const routes = ['/', '/login', '/canvas', '/canvas/[id]', '/docs/[...slug]', '/shop/[[...filters]]'].map(route => ({ route, segments: route.split('/').filter(Boolean) }))
  test('B13: normalizes locale, basePath, query and dynamic parts before matching', () => {
    const options = { basePath: '/app', locales: ['en', 'es'], localized: true }
    expect(normalizeLink('/app/en/login?next=/x#top', options)).toEqual({ path: '/login', locale: 'en' })
    expect(normalizeLink('/*/login', options)).toEqual({ path: '/login' })
    expect(normalizeLink('//cdn.example.com/x', options)).toBeUndefined()
    expect(matchRoute('/canvas/1', routes)).toBe('/canvas/[id]')
    expect(matchRoute('/canvas', routes)).toBe('/canvas')
    expect(matchRoute('/canvas/*', routes)).toBe('/canvas/[id]')
    expect(matchRoute('/docs/a/b', routes)).toBe('/docs/[...slug]')
    expect(matchRoute('/shop', routes)).toBe('/shop/[[...filters]]')
    expect(matchRoute('/nope/1', routes)).toBeUndefined()
  })

  test('B14: flows are maximal paths from entry routes, one per uncovered transition at most', () => {
    expect(staticFlows([{ from: '/', to: '/login' }, { from: '/login', to: '/canvas' }, { from: '/canvas', to: '/login' }, { from: '/guest', to: '/login' }]))
      .toEqual([['/', '/login', '/canvas'], ['/guest', '/login', '/canvas'], ['/canvas', '/login']])
    // A 40-route cycle is one capped path chain, not 40 pairs.
    const cycle = Array.from({ length: 40 }, (_, i) => ({ from: '/p' + i, to: '/p' + ((i + 1) % 40) }))
    const flows = staticFlows(cycle)
    expect(flows.length).toBeLessThanOrEqual(8)
    expect(new Set(flows.flatMap(flow => flow.slice(1).map((to, i) => flow[i] + '>' + to)))).toEqual(new Set(cycle.map(edge => edge.from + '>' + edge.to)))
  })
})
