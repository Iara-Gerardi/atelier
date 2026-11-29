#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pkgRoot = path.resolve(__dirname, '..')

const COMMANDS = {
  preview: ['vite', '--config', path.join(pkgRoot, 'vite.atelier.config.ts')],
  lab: ['node', '--import', 'tsx', path.join(pkgRoot, 'scripts/atelier-lab.ts')],
  scan: ['node', '--import', 'tsx', path.join(pkgRoot, 'scripts/atelier-scan.ts')],
  coverage: ['node', '--import', 'tsx', path.join(pkgRoot, 'scripts/atelier-coverage.ts')],
  catalog: ['node', '--import', 'tsx', path.join(pkgRoot, 'scripts/atelier-catalog.ts')],
  setup: ['npx', 'tsx', path.join(pkgRoot, 'scripts/atelier-setup.ts')],
  mcp: ['npx', 'tsx', path.join(pkgRoot, 'scripts/atelier-mcp/index.ts')],
  'gen-frame': ['npx', 'tsx', path.join(pkgRoot, 'scripts/generate-frame.ts')],
  'gen-scene': ['npx', 'tsx', path.join(pkgRoot, 'scripts/generate-scene.ts')],
  'gen-states': ['npx', 'tsx', path.join(pkgRoot, 'scripts/generate-states.ts')],
}

const [subcommand, ...rest] = process.argv.slice(2)

if (!subcommand || subcommand === '--help' || subcommand === '-h' || !(subcommand in COMMANDS)) {
  console.log('Atelier CLI')
  console.log('')
  console.log('Usage: atelier <command> [options]')
  console.log('')
  console.log('Commands:', Object.keys(COMMANDS).join(', '))
  process.exit(subcommand && !(subcommand in COMMANDS) ? 1 : 0)
}

const [bin, ...baseArgs] = COMMANDS[subcommand]
const result = spawnSync(bin, [...baseArgs, ...rest], {
  stdio: 'inherit',
  cwd: process.cwd(),
})
process.exit(result.status ?? 1)
