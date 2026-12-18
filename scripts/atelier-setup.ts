import { existsSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { atelierDir } from '../ai/tools/layout'
import path from 'node:path'
import { DEFAULT_MODELS } from '../ai/tools/provider'

interface SetupArgs {
  provider?: string
  model?: string
  apiKeyEnv?: string
  force?: boolean
}

interface ProviderDefaults {
  model: string
  apiKeyEnv: string
  /** npm package to install for direct providers; null for the gateway. */
  pkg: string | null
}

const PROVIDER_DEFAULTS: Record<string, ProviderDefaults> = {
  gateway: { model: DEFAULT_MODELS.gateway, apiKeyEnv: 'AI_GATEWAY_API_KEY', pkg: null },
  openai: { model: DEFAULT_MODELS.openai, apiKeyEnv: 'OPENAI_API_KEY', pkg: '@ai-sdk/openai' },
  anthropic: { model: DEFAULT_MODELS.anthropic, apiKeyEnv: 'ANTHROPIC_API_KEY', pkg: '@ai-sdk/anthropic' },
  google: {
    model: DEFAULT_MODELS.google,
    apiKeyEnv: 'GOOGLE_GENERATIVE_AI_API_KEY',
    pkg: '@ai-sdk/google',
  },
}

function readArgs(argv: string[]): SetupArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      provider: { type: 'string' },
      model: { type: 'string' },
      'api-key-env': { type: 'string' },
      force: { type: 'boolean' },
      root: { type: 'string' },
    },
  })
  return { provider: values.provider, model: values.model, apiKeyEnv: values['api-key-env'], force: values.force }
}

function usage(): string {
  return [
    'Configure the AI provider Atelier uses for model-assisted discovery and generation.',
    '',
    'Usage:',
    '  npx atelier setup --provider <gateway|openai|anthropic|google> [--model <id>] [--api-key-env <ENV>] [--force]',
    '',
    'Examples:',
    '  npx atelier setup --provider gateway',
    '  npx atelier setup --provider anthropic --model claude-sonnet-4-5',
  ].join('\n')
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2))
  // Writing a config is a consent decision: never pick a provider implicitly.
  const provider = args.provider
  if (!provider) {
    console.error(usage())
    process.exitCode = 2
    return
  }
  const defaults = PROVIDER_DEFAULTS[provider]
  if (!defaults) {
    console.error(`Unknown provider "${provider}".`)
    console.error(usage())
    process.exitCode = 1
    return
  }

  const config = {
    provider,
    model: args.model ?? defaults.model,
    apiKeyEnv: args.apiKeyEnv ?? defaults.apiKeyEnv,
  }

  const rootDir = path.resolve(process.env.ATELIER_ROOT || process.cwd())
  const configDir = atelierDir(rootDir)
  const configPath = path.resolve(configDir, 'ai.config.json')

  if (existsSync(configPath) && !args.force) {
    console.error(`${path.relative(rootDir, configPath)} already exists. Re-run with --force to overwrite.`)
    process.exitCode = 1
    return
  }

  await mkdir(configDir, { recursive: true })
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')

  console.log(`Wrote ${path.relative(rootDir, configPath)}:`)
  console.log(JSON.stringify(config, null, 2))
  console.log('')
  console.log(`Next steps:`)
  console.log(`  1. Set ${config.apiKeyEnv} in your environment (e.g. .env.local).`)
  if (defaults.pkg) {
    console.log(`  2. Install the AI SDK and the provider: npm install -D ai ${defaults.pkg}`)
  } else {
    console.log(`  2. Install the AI SDK: npm install -D ai`)
  }
  console.log(`  3. Run model-assisted discovery: npx atelier init (this file is your consent to send discovery evidence to the model)`)
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`atelier setup failed: ${message}`)
  process.exitCode = 1
})
