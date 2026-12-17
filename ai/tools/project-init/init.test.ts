import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { generateAtelierText } from '../provider'
import { initOutput, runAtelierInit } from './run'

vi.mock('../provider', () => ({
  ensureApiKeyPresent: vi.fn(),
  resolveAiConfig: vi.fn(() => ({ provider: 'gateway', model: 'openai/gpt-5.5' })),
  generateAtelierText: vi.fn(),
}))

const roots: string[] = []
const existingFrame = `
export const meta = { name: 'Shop', category: 'Store' }
export default { ready: { render: () => <ShopPage /> } }
import ShopPage from '../../app/shop/page'
`

async function makeProject(withFrame: boolean) {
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
  expect(JSON.parse(await readFile(path.join(root, '.atelier/generated/graph.json'), 'utf8')).fingerprint)
    .toBe(result.fingerprint)
  expect(JSON.parse(await readFile(path.join(root, initOutput), 'utf8')).fingerprint).toBe(result.fingerprint)
  expect(result.scenes.definitions.map(flow => flow.steps.map(step => step.route)))
    .toEqual(expect.arrayContaining([['/shop', '/checkout'], ['/checkout', '/complete']]))
  expect(result.states.definitions.find(frame => frame.file === 'app/shop/page.tsx')).toMatchObject({
    name: null, declared: [], candidates: expect.arrayContaining([expect.objectContaining({ axis: 'isLoading' })]),
  })
  expect(result.variants.signals.map(signal => signal.file)).toEqual(expect.arrayContaining([
    'app/shop/page.tsx', 'app/checkout/page.tsx',
  ]))
})

test('runs three bounded workflows concurrently and preserves grounded declarations', async () => {
  const root = await makeProject(true)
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
    expect(JSON.parse(await readFile(path.join(root, '.atelier/generated/graph.json'), 'utf8')).frames[0].name).toBe('Shop')
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
    if (context.navigation) return JSON.stringify([
      { name: 'Complete checkout', goal: 'Buy items and confirm checkout.', steps: ['/shop', '/checkout', '/complete'] },
      { name: 'Invented shortcut', goal: 'Jump to confirmation.', steps: ['/shop', '/complete'] },
    ])
    if (context.signals) {
      const first = context.signals.findIndex((signal: { file: string }) => signal.file === 'app/shop/page.tsx')
      const second = context.signals.findIndex((signal: { file: string }) => signal.file === 'app/checkout/page.tsx')
      return JSON.stringify([{ key: 'theme', label: 'Theme', description: 'Shared appearance.', values: ['light', 'dark'], default: 'light', evidence: [first, second] }])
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
  expect(result.variants).toMatchObject({ mode: 'ai', definitions: [{ key: 'theme', default: 'light' }] })
  expect(result.states.rejected).toBe(2)
  expect(result.states.definitions.find(frame => frame.name === 'Shop')).toMatchObject({
    declared: ['ready'], proposed: [{ key: 'loading' }],
  })
  expect(await readFile(path.join(root, '.atelier/frames/Shop.frame.tsx'), 'utf8')).toBe(existingFrame)
  expect(await runAtelierInit({ rootDir: root })).toEqual(expect.objectContaining({ fingerprint: result.fingerprint }))
  expect(generate).toHaveBeenCalledTimes(3)
})

test('keeps local results when one model workflow fails', async () => {
  const root = await makeProject(true)
  vi.mocked(generateAtelierText).mockImplementation(async ({ prompt }) => {
    if (prompt.includes('Group observed transitions')) throw new Error('Provider unavailable')
    return '[]'
  })
  const result = await runAtelierInit({ rootDir: root })
  expect(result.scenes).toMatchObject({ mode: 'fallback', definitions: expect.arrayContaining([
    expect.objectContaining({ name: '/shop → /checkout' }),
  ]) })
  expect(result.variants.mode).toBe('ai')
  expect(result.states.mode).toBe('ai')
})
