#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pkgRoot = path.resolve(__dirname, '..')

const COMMANDS = {
  init: 'atelier-init.ts',
  preview: null,
  scan: 'atelier-scan.ts',
  coverage: 'atelier-coverage.ts',
  catalog: 'atelier-catalog.ts',
  setup: 'atelier-setup.ts',
  mcp: 'atelier-mcp/index.ts',
  'gen-frame': 'generate-frame.ts',
  'gen-scene': 'generate-scene.ts',
  'gen-states': 'generate-states.ts',
}

const [subcommand, ...rest] = process.argv.slice(2)
const supported = Object.hasOwn(COMMANDS, subcommand)

if (!supported) {
  console.log('Atelier CLI')
  console.log('')
  console.log('Usage: atelier <command> [options]')
  console.log('')
  console.log('Commands:', Object.keys(COMMANDS).join(', '))
  process.exit(subcommand && subcommand !== '--help' && subcommand !== '-h' ? 1 : 0)
}

const config = path.join(pkgRoot, 'dist/preview/config.mjs')
const baseArgs = subcommand === 'preview'
  ? [
      fileURLToPath(new URL('bin/vite.js', import.meta.resolve('vite/package.json'))),
      '--config',
      existsSync(config) ? config : path.join(pkgRoot, 'vite.atelier.config.ts'),
    ]
  : ['--import', import.meta.resolve('tsx'), path.join(pkgRoot, 'scripts', COMMANDS[subcommand])]
const result = spawnSync(process.execPath, [...baseArgs, ...rest], {
  stdio: 'inherit',
  cwd: process.cwd(),
})
process.exit(result.status ?? 1)
