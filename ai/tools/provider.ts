import { readPath } from './layout'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { readProjectEnv } from './env'
import { loadOptional } from './optional'

/**
 * Provider-agnostic AI access for the Atelier generators.
 *
 * Two routes are supported so any developer can use Atelier regardless of which
 * AI subscription they hold:
 *  - `gateway` (default): the Vercel AI Gateway proxies every provider behind a
 *    single key. Model ids are `provider/model` (e.g. `openai/gpt-5.5`).
 *  - a direct provider (`openai`, `anthropic`, `google`, ...): the matching
 *    `@ai-sdk/<provider>` package is loaded lazily and called with the user's own
 *    key. Model ids are bare (e.g. `gpt-5.5`, `claude-sonnet-4-5`).
 *
 * The active choice is read from `atelier/ai.config.json` (written by
 * `npx atelier setup`) and may be overridden per call. Its presence is the
 * project's consent to send discovery evidence to a model (`hasAiConsent`).
 *
 * Keys are read per project root from the environment or its `.env*` files,
 * only the configured provider's variable, and passed to the provider client
 * explicitly: Atelier never copies a project's environment into its process.
 *
 * The `ai` package is an optional peer dependency: it is loaded only when a
 * model is actually called, so local analysis works without it.
 */

export interface AtelierAiConfig {
  /** `gateway` or a direct provider name such as `openai`, `anthropic`, `google`. */
  provider: string
  /** Model id. Prefixed (`openai/gpt-5.5`) for the gateway, bare otherwise. */
  model: string
  /** Env var that holds the API key for the active provider. */
  apiKeyEnv: string
}

interface DirectProviderSpec {
  /** npm package to import lazily. */
  pkg: string
  /** Named export that creates the provider client. */
  factory: string
  /** Default env var for this provider's API key. */
  apiKeyEnv: string
}

const DIRECT_PROVIDERS: Record<string, DirectProviderSpec> = {
  openai: { pkg: '@ai-sdk/openai', factory: 'createOpenAI', apiKeyEnv: 'OPENAI_API_KEY' },
  anthropic: { pkg: '@ai-sdk/anthropic', factory: 'createAnthropic', apiKeyEnv: 'ANTHROPIC_API_KEY' },
  google: {
    pkg: '@ai-sdk/google',
    factory: 'createGoogleGenerativeAI',
    apiKeyEnv: 'GOOGLE_GENERATIVE_AI_API_KEY',
  },
}

const GATEWAY_DEFAULT_MODEL = 'openai/gpt-5.5'

/** Default model per direct provider; ids accepted by each provider's API. */
export const DEFAULT_MODELS: Readonly<Record<string, string>> = {
  gateway: GATEWAY_DEFAULT_MODEL,
  openai: 'gpt-5.5',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
}

/** The only variables Atelier reads from the project's `.env*` files for model access. */
const PROVIDER_ENV_KEYS = [
  'ATELIER_AI_PROVIDER',
  'ATELIER_AI_MODEL',
  'AI_GATEWAY_MODEL',
  'AI_GATEWAY_API_KEY',
  ...Object.values(DIRECT_PROVIDERS).map(spec => spec.apiKeyEnv),
]

function projectEnv(rootDir: string, keys: string[]): Record<string, string> {
  return readProjectEnv(rootDir, keys)
}

/**
 * Resolve the active AI config from (in order of precedence): explicit env
 * overrides, `atelier/ai.config.json`, then built-in gateway defaults.
 */
export function resolveAiConfig(rootDir: string = process.cwd()): AtelierAiConfig {
  const env = projectEnv(rootDir, PROVIDER_ENV_KEYS)
  const fileConfig = readConfigFile(rootDir)
  const provider = env.ATELIER_AI_PROVIDER ?? fileConfig?.provider ?? 'gateway'
  const model =
    env.ATELIER_AI_MODEL ??
    fileConfig?.model ??
    (provider === 'gateway' ? env.AI_GATEWAY_MODEL ?? GATEWAY_DEFAULT_MODEL : defaultModelFor(provider))
  const apiKeyEnv = fileConfig?.apiKeyEnv ?? defaultApiKeyEnvFor(provider)

  return { provider, model, apiKeyEnv }
}

/** `atelier setup` writes `ai.config.json`; until then, commands never call a model on their own. */
export function hasAiConsent(rootDir: string = process.cwd()): boolean {
  return existsSync(readPath(rootDir, 'ai.config.json'))
}

function readConfigFile(rootDir: string): Partial<AtelierAiConfig> | null {
  const configPath = readPath(rootDir, 'ai.config.json')
  if (!existsSync(configPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<AtelierAiConfig>
    return parsed
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Could not parse atelier/ai.config.json: ${message}`)
  }
}

function defaultApiKeyEnvFor(provider: string): string {
  if (provider === 'gateway') return 'AI_GATEWAY_API_KEY'
  return DIRECT_PROVIDERS[provider]?.apiKeyEnv ?? 'AI_GATEWAY_API_KEY'
}

function defaultModelFor(provider: string): string {
  return DEFAULT_MODELS[provider] ?? GATEWAY_DEFAULT_MODEL
}

/** The effective default model, used as a fallback when no model is supplied. */
export function resolveDefaultModel(rootDir: string = process.cwd()): string {
  return resolveAiConfig(rootDir).model
}

/** The active provider's key, read from the environment or the project's `.env*` files. */
function apiKeyFor(config: AtelierAiConfig, rootDir: string): string | undefined {
  return projectEnv(rootDir, [config.apiKeyEnv])[config.apiKeyEnv]
}

/** Throw a clear, actionable error when the active provider's key is missing. Only that provider's variable counts. */
export function ensureApiKeyPresent(config: AtelierAiConfig, rootDir: string = process.cwd()): void {
  if (apiKeyFor(config, rootDir)) return
  throw new Error(
    `Missing API key for provider "${config.provider}". Set ${config.apiKeyEnv} in your environment or .env.local. Run \`npx atelier setup --provider <name> --force\` to reconfigure.`
  )
}

type AiModule = typeof import('ai')

function loadAi(): Promise<AiModule> {
  return loadOptional<AiModule>('ai', 'Model-assisted generation')
}

/**
 * AI SDK devtools record every prompt under `.devtools/` in the working
 * directory and edit `.gitignore`, so they are opt-in for Atelier developers
 * only (`ATELIER_AI_DEVTOOLS=1`) and never part of the installed package.
 */
async function withDevtools(ai: AiModule, model: Parameters<AiModule['wrapLanguageModel']>[0]['model']) {
  if (process.env.ATELIER_AI_DEVTOOLS !== '1') return model
  const { devToolsMiddleware } = await loadOptional<{ devToolsMiddleware: () => never }>('@ai-sdk/devtools', 'ATELIER_AI_DEVTOOLS')
  return ai.wrapLanguageModel({ model, middleware: devToolsMiddleware() })
}

async function createProviderModel(ai: AiModule, config: AtelierAiConfig, model: string, apiKey: string) {
  if (config.provider === 'gateway') {
    return withDevtools(ai, ai.createGateway({ apiKey })(model))
  }

  const spec = DIRECT_PROVIDERS[config.provider]
  if (!spec) {
    throw new Error(
      `Unknown AI provider "${config.provider}". Use "gateway" or one of: ${Object.keys(DIRECT_PROVIDERS).join(', ')}.`
    )
  }

  let mod: Record<string, unknown>
  try {
    mod = (await import(spec.pkg)) as Record<string, unknown>
  } catch {
    throw new Error(
      `Provider "${config.provider}" requires the ${spec.pkg} package. Install it with \`npm install ${spec.pkg}\`.`
    )
  }

  const factory = mod[spec.factory] as
    | ((options: { apiKey?: string }) => (modelId: string) => unknown)
    | undefined
  if (typeof factory !== 'function') {
    throw new Error(`${spec.pkg} does not export ${spec.factory}().`)
  }

  const client = factory({ apiKey })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return withDevtools(ai, client(model) as any)
}

/**
 * Generate text using the configured provider. `model` overrides the configured
 * default for a single call. Honors `atelier/ai.config.json` and env overrides.
 */
export async function generateAtelierText(params: {
  prompt: string
  model?: string
  rootDir?: string
  maxOutputTokens?: number
  maxRetries?: number
  abortSignal?: AbortSignal
}): Promise<string> {
  const rootDir = params.rootDir ?? process.cwd()
  const config = resolveAiConfig(rootDir)
  const model = params.model ?? config.model
  ensureApiKeyPresent(config, rootDir)

  const ai = await loadAi()
  const result = await ai.generateText({
    model: await createProviderModel(ai, config, model, apiKeyFor(config, rootDir)!),
    prompt: params.prompt,
    maxOutputTokens: params.maxOutputTokens,
    maxRetries: params.maxRetries,
    abortSignal: params.abortSignal,
  })
  return result.text
}
