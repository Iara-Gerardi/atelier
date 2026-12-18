import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadProjectEnvKeys, readProjectEnv } from './env'
import { ensureApiKeyPresent, resolveAiConfig } from './provider'

const roots: string[] = []
beforeEach(() => {
  // Vitest sets NODE_ENV=test, where Next.js (and Atelier) skip .env.local.
  vi.stubEnv('NODE_ENV', 'development')
})
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function project(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atelier-env-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text)
  return root
}

describe('project env loading (C1: no @next/env)', () => {
  it('reads only the requested keys, with Next.js file precedence', () => {
    const root = project({
      '.env': 'ATELIER_TEST_A=from-env\nATELIER_TEST_B=from-env\nDATABASE_URL=secret\n',
      '.env.local': 'ATELIER_TEST_A=from-local\n',
      '.env.development.local': 'ATELIER_TEST_B=from-dev-local\n',
    })
    expect(readProjectEnv(root, ['ATELIER_TEST_A', 'ATELIER_TEST_B', 'MISSING'])).toEqual({ ATELIER_TEST_A: 'from-local', ATELIER_TEST_B: 'from-dev-local' })
  })

  it('lets process.env win and never copies unrelated variables', () => {
    vi.stubEnv('ATELIER_TEST_A', 'from-shell')
    vi.stubEnv('DATABASE_URL', undefined as unknown as string)
    const root = project({ '.env.local': 'ATELIER_TEST_A=from-file\nATELIER_TEST_C=c\nDATABASE_URL=secret\n' })
    loadProjectEnvKeys(root, ['ATELIER_TEST_A', 'ATELIER_TEST_C'])
    expect(process.env.ATELIER_TEST_A).toBe('from-shell')
    expect(process.env.ATELIER_TEST_C).toBe('c')
    expect(process.env.DATABASE_URL).toBeUndefined()
    delete process.env.ATELIER_TEST_C
  })

  it('resolves the provider key from .env.local without crashing', () => {
    vi.stubEnv('AI_GATEWAY_API_KEY', undefined as unknown as string)
    vi.stubEnv('OPENAI_API_KEY', undefined as unknown as string)
    vi.stubEnv('ANTHROPIC_API_KEY', undefined as unknown as string)
    const root = project({ '.env.local': 'ANTHROPIC_API_KEY=test-key\n', 'package.json': '{}' })
    const config = { provider: 'anthropic', model: 'm', apiKeyEnv: 'ANTHROPIC_API_KEY' }
    expect(() => ensureApiKeyPresent(config, root)).not.toThrow()
    expect(resolveAiConfig(root).provider).toBe('gateway')
    delete process.env.ANTHROPIC_API_KEY
  })
})
