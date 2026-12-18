/**
 * Doc lint (C17): user-facing docs must not point at removed features or the
 * old layout, and every CLI command, flag and MCP tool they name must exist.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMANDS } from './cli/commands'

const repo = path.resolve(__dirname, '..')

function markdown(dir: string): string[] {
  return readdirSync(path.join(repo, dir)).flatMap((name) => {
    const file = path.join(dir, name)
    if (statSync(path.join(repo, file)).isDirectory()) return markdown(file)
    return file.endsWith('.md') ? [file] : []
  })
}

const docs = ['README.md', 'AGENTS.md', 'features/README.md', ...markdown('docs'), ...markdown('.agents/skills'), ...markdown('.github/agents')]
const read = (file: string) => readFileSync(path.join(repo, file), 'utf8')

const forbidden: [RegExp, string][] = [
  [/npm run (gen-|atelier:)/, 'package scripts that do not exist; use `npx atelier <command>`'],
  [/@\/\.atelier\//, 'imports from the workbench; use @iaragerardi/atelier/types'],
  [/\.atelier\/(frames|mocks|scenes|variants|plans|states|generated|coverage|ai\.config)/, 'the old project layout; project files live in atelier/'],
  [/api\/registry|gen-states|useSceneAction|--settle-ms|settleMs/, 'a removed command, endpoint or API'],
  [/Lab Mode|QA (agents?|cases?)\b/i, 'a deleted feature'],
]

describe('docs', () => {
  it.each(docs)('%s names no removed feature, command or path', (file) => {
    const problems = read(file).split('\n').flatMap((line, index) =>
      forbidden.filter(([pattern]) => pattern.test(line)).map(([, why]) => `${file}:${index + 1}: ${why}\n  ${line.trim()}`))
    expect(problems).toEqual([])
  })

  it('every `atelier <command>` the docs name exists', () => {
    const names = new Set(COMMANDS.map((command) => command.name))
    const used = docs.flatMap((file) => [...read(file).matchAll(/(?:npx |`)atelier ([a-z][\w-]*)/g)].map((match) => [file, match[1]] as const))
    expect(used.filter(([, name]) => !names.has(name))).toEqual([])
  })

  it("the README CLI table lists only each command's real flags", () => {
    const readme = read('README.md')
    const cli = readme.slice(readme.indexOf('\n## CLI'), readme.indexOf('\n## ', readme.indexOf('\n## CLI') + 1))
    const rows = cli.split('\n').filter((line) => /^\| `atelier [a-z-]+/.test(line))
    expect(rows.length).toBe(COMMANDS.length)
    for (const row of rows) {
      const command = COMMANDS.find((item) => item.name === /^\| `atelier ([a-z-]+)/.exec(row)![1])!
      const flags = new Set([...command.options.map((option) => option.name), 'help', 'root'])
      const named = [...row.matchAll(/`--([a-z][\w-]*)/g)].map((match) => match[1])
      expect(named.filter((flag) => !flags.has(flag)), row).toEqual([])
    }
  })

  it('every MCP tool the docs name exists', () => {
    const server = read('scripts/atelier-mcp/index.ts')
    const tools = new Set([...server.matchAll(/server\.tool\(\s*'([a-z_]+)'/g)].map((match) => match[1]))
    expect(tools.size).toBeGreaterThan(5)
    const named = docs.flatMap((file) => [...read(file).matchAll(/`((?:list|get|navigate|generate|scan|trace|capture)_[a-z_]+)`/g)].map((match) => match[1]))
    expect(named.filter((tool) => !tools.has(tool))).toEqual([])
  })
})
