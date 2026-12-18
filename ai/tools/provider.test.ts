import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'

const ai = vi.hoisted(() => ({
  createGateway: vi.fn((options: { apiKey: string }) => (model: string) => ({ model, apiKey: options.apiKey })),
  gateway: vi.fn(),
  wrapLanguageModel: vi.fn(),
  generateText: vi.fn(async () => ({ text: 'ok' })),
}))
vi.mock('ai', () => ai)

import { DEFAULT_MODELS, ensureApiKeyPresent, generateAtelierText, hasAiConsent, resolveAiConfig } from './provider'
import { runAtelierInit } from './project-init/run'

const roots: string[] = []
function project(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'atelier-provider-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}
const page = { 'app/page.tsx': 'export default function Home() { return <a href="/about">About</a> }', 'app/about/page.tsx': 'export default function About() { return <p>About</p> }', 'package.json': '{}' }

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('C8: with API keys in .env.local but no consent, init never calls a model or the network', async () => {
  for (const key of ['OPENAI_API_KEY', 'AI_GATEWAY_API_KEY']) vi.stubEnv(key, '')
  const root = project({ ...page, '.env': 'OPENAI_API_KEY=sk-test\nAI_GATEWAY_API_KEY=gw-test\n' })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const result = await runAtelierInit({ rootDir: root })
  expect(fetch).not.toHaveBeenCalled()
  expect(ai.generateText).not.toHaveBeenCalled()
  expect(result).toMatchObject({ provider: null, model: null, analysisNotice: expect.stringContaining('atelier setup') })
  expect(hasAiConsent(root)).toBe(false)
  expect(process.env.OPENAI_API_KEY).toBe('')
})

test('B17: a gateway config with only OPENAI_API_KEY falls back to local analysis with a clear notice', async () => {
  for (const key of ['OPENAI_API_KEY', 'AI_GATEWAY_API_KEY']) vi.stubEnv(key, '')
  const root = project({ ...page, '.env': 'OPENAI_API_KEY=sk-test\n', 'atelier/ai.config.json': JSON.stringify({ provider: 'gateway', model: 'openai/gpt-5.5', apiKeyEnv: 'AI_GATEWAY_API_KEY' }) })
  expect(() => ensureApiKeyPresent(resolveAiConfig(root), root)).toThrow(/AI_GATEWAY_API_KEY/)
  const result = await runAtelierInit({ rootDir: root })
  expect(result.analysisNotice).toMatch(/No API key .*AI_GATEWAY_API_KEY/)
  expect(ai.generateText).not.toHaveBeenCalled()
})

test('C7: model calls pass the key explicitly and leave no .devtools or .gitignore changes', async () => {
  vi.stubEnv('AI_GATEWAY_API_KEY', '')
  vi.stubEnv('ATELIER_AI_DEVTOOLS', '')
  const root = project({ ...page, '.gitignore': 'node_modules\n', '.env': 'AI_GATEWAY_API_KEY=gw-test\n', 'atelier/ai.config.json': JSON.stringify({ provider: 'gateway', model: 'openai/gpt-5.5', apiKeyEnv: 'AI_GATEWAY_API_KEY' }) })
  const cwd = process.cwd()
  process.chdir(root)
  try {
    expect(await generateAtelierText({ prompt: 'hi', rootDir: root })).toBe('ok')
  } finally { process.chdir(cwd) }
  expect(ai.createGateway).toHaveBeenCalledWith({ apiKey: 'gw-test' })
  expect(ai.wrapLanguageModel).not.toHaveBeenCalled()
  expect(existsSync(path.join(root, '.devtools'))).toBe(false)
  expect(readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe('node_modules\n')
  expect(process.env.AI_GATEWAY_API_KEY).toBe('')
  expect(readFileSync(path.join(__dirname, 'provider.ts'), 'utf8')).not.toMatch(/^import .*@ai-sdk\/devtools/m)
})

test('B17: default model ids are current ids for each provider', () => {
  expect(DEFAULT_MODELS).toEqual({ gateway: 'openai/gpt-5.5', openai: 'gpt-5.5', anthropic: 'claude-sonnet-4-5', google: 'gemini-2.5-flash' })
  const root = project({ 'atelier/ai.config.json': JSON.stringify({ provider: 'anthropic' }) })
  expect(resolveAiConfig(root)).toEqual({ provider: 'anthropic', model: 'claude-sonnet-4-5', apiKeyEnv: 'ANTHROPIC_API_KEY' })
})
