import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { generateAtelierText } from '../provider'
import { initOutput, runAtelierInit } from './run'

vi.mock('../provider', () => ({
  ensureApiKeyPresent: vi.fn(),
  hasAiConsent: vi.fn(() => true),
  resolveAiConfig: vi.fn(() => ({ provider: 'gateway', model: 'openai/gpt-5.5' })),
  generateAtelierText: vi.fn(),
}))

const roots: string[] = []
const existingFrame = `
export const meta = { name: 'Shop', category: 'Store' }
export default { ready: { render: () => <ShopPage /> } }
import ShopPage from '../../app/shop/page'
`

async function makeProject(withFrame: boolean, extra: Record<string, string> = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'atelier-init-'))
  roots.push(root)
  const files = {
    'app/shop/page.tsx': `export default function ShopPage() {
      const theme = 'light'
      const isLoading = true
      return <div>{isLoading ? <p>Loading</p> : <a href="/checkout">Checkout</a>}{theme === 'light' && <p>Light</p>}</div>
    }`,
    'app/checkout/page.tsx': `export default function Checkout() {
      const theme = 'dark'
      return <div>{theme === 'dark' && <p>Dark</p>}<a href="/complete">Complete</a></div>
    }`,
    'app/complete/page.tsx': 'export default function Complete() { return <p>Done</p> }',
    '.env.local': 'DO_NOT_PUT_THIS_IN_A_PROMPT=secret',
    ...(withFrame ? { '.atelier/frames/Shop.frame.tsx': existingFrame } : {}),
    ...extra,
  }
  for (const [file, text] of Object.entries(files)) {
    const absolute = path.join(root, file)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, text)
  }
  return root
}

afterEach(async () => {
  vi.clearAllMocks()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

test('persists the graph and local flow and state discovery before any frames exist', async () => {
  const root = await makeProject(false)
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  expect(generateAtelierText).not.toHaveBeenCalled()
  expect(JSON.parse(await readFile(path.join(root, 'atelier/generated/graph.json'), 'utf8')).fingerprint)
    .toBe(result.fingerprint)
  expect(JSON.parse(await readFile(path.join(root, initOutput), 'utf8')).fingerprint).toBe(result.fingerprint)
  // Transitions are chained into one flow, not one scene per route pair (B14).
  expect(result.scenes.definitions.map(flow => flow.steps.map(step => step.route))).toEqual([['/shop', '/checkout', '/complete']])
  expect(result.states.definitions.find(frame => frame.file === 'app/shop/page.tsx')).toMatchObject({
    name: null, declared: [], candidates: expect.arrayContaining([expect.objectContaining({ axis: 'isLoading' })]),
  })
  // Local `theme` constants are not global axes (B8: typed sources only).
  expect(result.variants.candidates).toEqual([])
})

const themeHook = {
  'lib/theme.ts': "export function useTheme(): 'light' | 'dark' { return 'light' }",
  'components/Header.tsx': "import { useTheme } from '../lib/theme'\nexport function Header() { return <header>{useTheme()}</header> }",
  'components/Footer.tsx': "import { useTheme } from '../lib/theme'\nexport function Footer() { return <footer>{useTheme()}</footer> }",
}

test('runs three bounded workflows concurrently and preserves grounded declarations', async () => {
  const root = await makeProject(true, themeHook)
  const pending: (() => void)[] = []
  const generate = vi.mocked(generateAtelierText)
  generate.mockImplementation(async ({ prompt, maxRetries, maxOutputTokens, model, abortSignal }) => {
    // Hold every request until all three arrive to verify the calls overlap.
    await new Promise<void>(resolve => {
      pending.push(resolve)
      if (pending.length === 3) pending.forEach(unblock => unblock())
    })
    expect(maxRetries).toBe(0)
    expect(maxOutputTokens).toBe(2400)
    expect(model).toBe('openai/gpt-5-mini')
    expect(abortSignal).toBeInstanceOf(AbortSignal)
    expect(prompt).not.toContain('DO_NOT_PUT_THIS_IN_A_PROMPT')
    expect(JSON.parse(await readFile(path.join(root, 'atelier/generated/graph.json'), 'utf8')).frames[0].name).toBe('Shop')
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
    if (context.navigation) return JSON.stringify([
      { name: 'Complete checkout', goal: 'Buy items and confirm checkout.', steps: ['/shop', '/checkout', '/complete'] },
      { name: 'Invented shortcut', goal: 'Jump to confirmation.', steps: ['/shop', '/complete'] },
    ])
    if (context.candidates) {
      expect(context.candidates.map((item: { key: string }) => item.key)).toEqual(['theme'])
      return JSON.stringify([{ key: 'theme', label: 'Appearance', description: 'Shared appearance.' }, { key: 'invented', label: 'X', description: 'Not a candidate.' }])
    }
    const frame = context.find((item: { name: string | null }) => item.name === 'Shop').index
    return JSON.stringify([
      { frame, key: 'loading', description: 'Waiting for shop data.', evidence: [0] },
      { frame, key: 'ready', description: 'Do not replace this.', evidence: [0] },
      { frame, key: 'invented', description: 'Invalid evidence ID.', evidence: [999] },
    ])
  })
  const result = await runAtelierInit({ rootDir: root })
  expect(result.scenes).toMatchObject({ mode: 'ai', rejected: 1, definitions: [{ name: 'Complete checkout' }] })
  expect(result.variants).toMatchObject({ mode: 'ai', definitions: [{ key: 'theme', label: 'Appearance', default: 'light', origin: 'model' }] })
  expect(result.states.rejected).toBe(2)
  expect(result.states.definitions.find(frame => frame.name === 'Shop')).toMatchObject({
    declared: ['ready'], proposed: [{ key: 'loading' }],
  })
  expect(await readFile(path.join(root, '.atelier/frames/Shop.frame.tsx'), 'utf8')).toBe(existingFrame)
  expect(await runAtelierInit({ rootDir: root })).toEqual(expect.objectContaining({ fingerprint: result.fingerprint }))
  expect(generate).toHaveBeenCalledTimes(3)
})

test('keeps local results when one model workflow fails', async () => {
  const root = await makeProject(true, themeHook)
  vi.mocked(generateAtelierText).mockImplementation(async ({ prompt }) => {
    if (prompt.includes('Group observed transitions')) throw new Error('Provider unavailable')
    return '[]'
  })
  const result = await runAtelierInit({ rootDir: root })
  expect(result.scenes).toMatchObject({ mode: 'fallback', definitions: expect.arrayContaining([
    expect.objectContaining({ name: '/shop → /checkout → /complete', origin: 'static' }),
  ]) })
  expect(result.variants.mode).toBe('ai')
  expect(result.states.mode).toBe('ai')
})

test('resolves locale-independent links under a Next.js locale segment', async () => {
  const root = await makeProject(false)
  const { rename } = await import('node:fs/promises')
  await mkdir(path.join(root, 'app/[locale]'))
  for (const route of ['shop', 'checkout', 'complete']) {
    await rename(path.join(root, 'app', route), path.join(root, 'app/[locale]', route))
  }
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  expect(Object.values(result.previews!.scenes).map(scene => scene.name)).toEqual(['/shop → /checkout → /complete'])
})

test('generates usable src previews, preserves edits and removes obsolete owned previews', async () => {
  const root = await makeProject(false)
  const { rename, appendFile } = await import('node:fs/promises')
  await mkdir(path.join(root, 'src/components'), { recursive: true })
  await rename(path.join(root, 'app'), path.join(root, 'src/app'))
  const component = path.join(root, 'src/components/Badge.tsx')
  await writeFile(component, "export function Badge({status}: {status: 'idle' | 'busy'}) { return <p>{status}</p> }")
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  const directory = path.join(root, 'src/atelier')
  const graph = JSON.parse(await readFile(path.join(directory, 'generated/graph.json'), 'utf8'))
  expect(graph.frames).toHaveLength(4)
  expect(graph.frames).toContainEqual(expect.objectContaining({ name: 'Badge', states: ['default', 'busy'] }))
  expect(graph.findings.filter((finding: { severity: string }) => finding.severity === 'error')).toEqual([])
  expect(Object.values(result.previews!.scenes).map(scene => scene.name)).toEqual(['/shop → /checkout → /complete'])
  const badge = path.join(root, graph.frames.find((frame: { name: string }) => frame.name === 'Badge').file)
  await appendFile(badge, '// user edit')
  await runAtelierInit({ rootDir: root, staticOnly: true })
  expect(await readFile(badge, 'utf8')).toContain('// user edit')
  await rm(path.join(root, 'src/app/complete/page.tsx'))
  const refreshed = await runAtelierInit({ rootDir: root, staticOnly: true })
  expect(Object.values(refreshed.previews!.scenes).map(scene => scene.name)).toEqual(['/shop → /checkout'])
  expect(refreshed.previews?.files.filter(file => file.endsWith('.scene.tsx'))).toHaveLength(1)
  expect(await readFile(badge, 'utf8')).toContain('// user edit')
}, 30_000)

test('binds a shared axis-named prop to a static global axis, without a model (B8)', async () => {
  const root = await makeProject(false)
  await mkdir(path.join(root, 'components'))
  for (const name of ['Header', 'Footer']) {
    await writeFile(path.join(root, 'components', name + '.tsx'),
      'export function ' + name + "({theme}: {theme: 'light' | 'dark'}) { return <div>{theme}</div> }")
  }
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  expect(generateAtelierText).not.toHaveBeenCalled()
  expect(result.variants.candidates).toEqual([expect.objectContaining({ key: 'theme', status: 'promoted', adapters: ['prop'], origin: 'static' })])
  const graph = JSON.parse(await readFile(path.join(root, 'atelier/generated/graph.json'), 'utf8'))
  expect(graph.variants.theme.default).toBe('light')
  expect(graph.frames.filter((frame: {variants: string[]}) => frame.variants.includes('theme'))).toHaveLength(2)
  // Bound props are never enumerated as states.
  expect(graph.frames.flatMap((frame: {states: string[]}) => frame.states)).not.toContain('dark')
})

test('keeps model proposals unscored when the decision engine fails (B18)', async () => {
  const root = await makeProject(false)
  vi.stubEnv('TYPESAFE_API_KEY', '')
  vi.mocked(generateAtelierText).mockImplementation(async ({ prompt }) => prompt.includes('Group observed transitions')
    ? JSON.stringify([{ name: 'Checkout', goal: 'Complete order', steps: ['/shop', '/checkout', '/complete'] }]) : '[]')
  try {
    const result = await runAtelierInit({ rootDir: root, decisions: 'jev' })
    expect(result.scenes).toMatchObject({ mode: 'ai', scores: null, scoring: { error: expect.stringContaining('TYPESAFE_API_KEY') }, definitions: [{ name: 'Checkout', origin: 'model' }] })
  } finally { vi.unstubAllEnvs() }
})

test.each(['jev'])('filters unsupported proposals in the %s workflow and caches the decision', async decisions => {
  const root = await makeProject(false)
  vi.stubEnv('TYPESAFE_API_KEY', 'test')
  vi.stubEnv('GEMINI_API_KEY', 'test')
  const request = vi.fn(async () => Response.json({ answers: { proposal_0: { noul: 0.2 }, proposal_1: { noul: 0.95 } } }))
  vi.stubGlobal('fetch', request)
  try {
    vi.mocked(generateAtelierText).mockImplementation(async ({ prompt }) => prompt.includes('Group observed transitions')
      ? JSON.stringify([
        { name: 'Wrong goal', goal: 'Order tickets', steps: ['/shop', '/checkout'] },
        { name: 'Checkout', goal: 'Complete order', steps: ['/checkout', '/complete'] },
      ]) : '[]')
    const run = () => runAtelierInit({ rootDir: root, decisions })
    const result = await run()
    expect(result.scenes.rejected).toBe(1)
    expect(result.scenes.definitions.map(flow => flow.name)).toEqual(['Checkout', '/shop → /checkout'])
    await run()
    expect(request).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})

test('generates bounded nested data, labels and callbacks for interactive frames', async () => {
  const root = await makeProject(false)
  await mkdir(path.join(root, 'components'))
  await writeFile(path.join(root, 'components/ActionButton.tsx'), `
    type Item = { title: string; owner: { id: number }; next?: Item }
    export function ActionButton(props: { items: Item[]; children?: string; onClick: () => void }) {
      return <button onClick={props.onClick}>{props.items[0].owner.id}{props.children}</button>
    }
  `)
  await writeFile(path.join(root, 'components/Endless.tsx'), `
    type Node = { label: string; next: Node }
    export function Endless({ node }: { node: Node }) { return <p>{node.label}</p> }
  `)
  const result = await runAtelierInit({ rootDir: root, staticOnly: true })
  const frames = await Promise.all(result.previews!.files.filter(file => file.endsWith('.frame.tsx'))
    .map(file => readFile(path.join(root, 'atelier', file), 'utf8')))
  const button = frames.find(text => text.includes('ActionButton as Preview'))!
  expect(button).toContain('items: [{ title: "Sample title 1", owner: { id: 1 }')
  expect(button).toContain('onClick: () => {}')
  expect(button).not.toContain('Action Button')
  expect(button).not.toContain('undefined')
  expect(button.length).toBeLessThan(6000)
  // A required recursive field has no finite value: reported, never emitted half-built.
  expect(result.previews!.skipped).toContainEqual(expect.objectContaining({ id: 'components/Endless.tsx#Endless', reason: 'fixture-truncated' }))
})
