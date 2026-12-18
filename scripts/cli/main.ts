import path from 'node:path'
import { parseArgs } from 'node:util'
import { packageVersion } from '../../ai/tools/package'
import { COMMANDS, findCommand, type CommandSpec, type OptionSpec } from './commands'
import { findProjectRoot } from './root'

/** Exit codes: 0 success, 1 the command failed, 2 the command line was invalid. */
export const EXIT_USAGE = 2

class UsageError extends Error {
  constructor(message: string, readonly command?: CommandSpec) {
    super(message)
  }
}

function pad(text: string, width: number) {
  return text.length >= width ? `${text}  ` : text.padEnd(width)
}

export function globalHelp(): string {
  const width = Math.max(...COMMANDS.map(command => command.name.length)) + 4
  return [
    `Atelier ${packageVersion()}: a dev-only workbench for React and Next.js components.`,
    '',
    'Usage: npx atelier <command> [options]',
    '',
    'Commands:',
    ...COMMANDS.map(command => `  ${pad(command.name, width)}${command.summary}`),
    '',
    'Options:',
    '  --root <dir>   Project root. Default: the nearest package.json at or above the current directory.',
    '  -h, --help     Show help. `npx atelier <command> --help` shows a command\'s options.',
    '  -v, --version  Print the version.',
    '',
    'Start with `npx atelier init`, then `npx atelier preview`.',
  ].join('\n')
}

function optionLabel(option: OptionSpec) {
  return `${option.short ? `-${option.short}, ` : ''}--${option.name}${option.value ? ` ${option.value}` : ''}`
}

export function commandHelp(command: CommandSpec): string {
  const options = [...command.options, { name: 'help', short: 'h', type: 'boolean', description: 'Show this help.' } satisfies OptionSpec]
  const width = Math.max(...options.map(option => optionLabel(option).length)) + 4
  return [
    command.summary,
    '',
    `Usage: ${command.usage}`,
    '',
    'Options:',
    ...options.map(option => `  ${pad(optionLabel(option), width)}${option.description}`),
    ...(command.examples?.length ? ['', 'Examples:', ...command.examples.map(example => `  ${example}`)] : []),
  ].join('\n')
}

interface Parsed {
  command: CommandSpec
  /** Arguments for the command, `--root` removed unless the command parses it. */
  args: string[]
  root: string
  help: boolean
}

function parseCommandLine(command: CommandSpec, argv: string[], cwd: string): Parsed {
  const options = Object.fromEntries([
    ...command.options.map(option => [option.name, { type: option.type, ...(option.short ? { short: option.short } : {}) }]),
    ['help', { type: 'boolean', short: 'h' }],
  ]) as NonNullable<Parameters<typeof parseArgs>[0]>['options']
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: Boolean(command.positional), strict: true, tokens: true })
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/\. To specify a positional argument[\s\S]*$/, '.') : String(error)
    throw new UsageError(message, command)
  }
  const values = parsed.values as Record<string, string | boolean | undefined>
  if (values.help) return { command, args: [], root: cwd, help: true }
  if (parsed.positionals.length > 1) throw new UsageError(`Unexpected argument "${parsed.positionals[1]}".`, command)
  for (const required of command.requires ?? []) {
    const fromPositional = required === command.positional && parsed.positionals.length > 0
    if (values[required] === undefined && !fromPositional) throw new UsageError(`Missing --${required}.`, command)
  }

  const rootValue = typeof values.root === 'string' ? values.root : undefined
  const root = rootValue ? path.resolve(cwd, rootValue) : findProjectRoot(cwd)

  // Rebuild the argument list from tokens: drop --root (applied through the
  // working directory) and make path options absolute before the CLI changes
  // directory to the project root.
  const args: string[] = []
  for (const token of parsed.tokens ?? []) {
    if (token.kind === 'positional') args.push(token.value)
    if (token.kind !== 'option') continue
    const spec = command.options.find(option => option.name === token.name)
    if (token.name === 'root') continue
    args.push(`--${token.name}`)
    if (token.value !== undefined) args.push(spec?.path ? path.resolve(cwd, token.value) : token.value)
  }
  if (command.passRoot) args.push('--root', root)
  return { command, args, root, help: false }
}

/**
 * Entry point of the `atelier` binary. Commands run in this process (no child
 * processes), so signals reach the dev server and the MCP server directly and
 * nothing is left running when the CLI is stopped.
 */
export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const [first, ...rest] = argv
  if (first === undefined || first === '--help' || first === '-h') {
    console.log(globalHelp())
    return
  }
  if (first === 'help') {
    const command = findCommand(rest[0])
    if (rest[0] && !command) return usageFailure(new UsageError(`Unknown command "${rest[0]}".`))
    console.log(command ? commandHelp(command) : globalHelp())
    return
  }
  if (first === '--version' || first === '-v') {
    console.log(packageVersion())
    return
  }
  const command = findCommand(first)
  if (!command) {
    return usageFailure(new UsageError(first.startsWith('-') ? `Unknown option "${first}".` : `Unknown command "${first}".`))
  }

  let parsed: Parsed
  try {
    parsed = parseCommandLine(command, rest, process.cwd())
  } catch (error) {
    if (error instanceof UsageError) return usageFailure(error)
    throw error
  }
  if (parsed.help) {
    console.log(commandHelp(command))
    return
  }

  process.env.ATELIER_ROOT = parsed.root
  try {
    process.chdir(parsed.root)
  } catch {
    console.error(`atelier: project root ${parsed.root} does not exist.`)
    process.exitCode = 1
    return
  }
  // Command modules read their own arguments from process.argv and run on import.
  process.argv = [process.argv[0], `atelier-${command.name}`, ...parsed.args]
  await command.load()
}

function usageFailure(error: UsageError): void {
  console.error(`atelier: ${error.message}`)
  console.error('')
  console.error(error.command ? commandHelp(error.command) : globalHelp())
  process.exitCode = EXIT_USAGE
}
