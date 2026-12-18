// Runs the real `atelier` binary as a child process (bin/atelier.mjs → ESM sources),
// never an in-process import: C1 slipped through because no test did this.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { packageRoot, packageVersion } from '../../ai/tools/package'
import { COMMANDS } from './commands'

const BIN = path.join(packageRoot(), 'bin/atelier.mjs')
const FIXTURE = path.join(packageRoot(), 'test/fixtures/projects/cli-src-alias')
// No model credentials: nothing may leave the machine.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(_API_KEY|^JEV_API)$/.test(key))) as NodeJS.ProcessEnv
let root: string

function atelier(cwd: string, ...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8', timeout: 120_000 })
}
const out = (result: SpawnSyncReturns<string>) => `${result.stdout}${result.stderr}`

function listing(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String).filter(file => !file.startsWith('node_modules')).sort()
}

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-'))
  cpSync(FIXTURE, root, { recursive: true })
  symlinkSync(path.join(packageRoot(), 'node_modules'), path.join(root, 'node_modules'), 'junction')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('atelier CLI contract (C10)', () => {
  it('prints help and the version with exit 0', () => {
    const help = atelier(root, '--help')
    expect(help.status).toBe(0)
    for (const command of COMMANDS) expect(help.stdout).toContain(command.name)
    const version = atelier(root, '--version')
    expect(version.status).toBe(0)
    expect(version.stdout.trim()).toBe(packageVersion())
  })

  it('rejects unknown commands and options on stderr with exit 2', () => {
    const unknown = atelier(root, 'bogus')
    expect(unknown.status).toBe(2)
    expect(unknown.stderr).toContain('Unknown command "bogus"')
    expect(unknown.stdout).toBe('')
    const badFlag = atelier(root, 'scan', '--nope')
    expect(badFlag.status).toBe(2)
    expect(badFlag.stderr).toMatch(/Unknown option '--nope'/)
  })

  it('answers <command> --help for every command without side effects', () => {
    const before = listing(root)
    for (const command of COMMANDS) {
      const result = atelier(root, command.name, '--help')
      expect(result.status, out(result)).toBe(0)
      expect(result.stdout).toContain('Usage: npx atelier ' + command.name)
      expect(out(result)).not.toMatch(/npm run|TypeError|ERR_/)
    }
    expect(listing(root)).toEqual(before)
  }, 60_000)

  it('setup without --provider writes nothing and exits 2', () => {
    const result = atelier(root, 'setup')
    expect(result.status).toBe(2)
    expect(existsSync(path.join(root, 'src/atelier/ai.config.json'))).toBe(false)
  })
})

describe('atelier commands in a project (C1, C11)', () => {
  it('init without flags succeeds and stays local until model use is opted into (C1, C8)', () => {
    const result = atelier(os.tmpdir(), 'init', '--root', root)
    expect(result.status, out(result)).toBe(0)
    expect(out(result)).toContain('Local analysis only')
    expect(existsSync(path.join(root, 'src/atelier/generated/init.json'))).toBe(true)
  }, 120_000)

  it('gen-frame works on a src/ file with the project alias and writes nothing in preview (C1, C12, B16)', () => {
    const result = atelier(root, 'gen-frame', '--src', 'src/components/Greeting.tsx', '--preview')
    expect(result.status, out(result)).toBe(0)
    expect(out(result)).toMatch(/src\/atelier\/frames\/Greeting\.frame\.tsx[\s\S]*import \{ Greeting as Preview \} from "\.\.\/\.\.\/components\/Greeting"/)
    expect(existsSync(path.join(root, 'src/atelier/frames/Greeting.frame.tsx'))).toBe(false)
  }, 120_000)

  it('gen-frame writes once and refuses to replace the frame without --force (B16)', () => {
    const first = atelier(root, 'gen-frame', 'src/components/Greeting.tsx')
    expect(first.status, out(first)).toBe(0)
    const frame = path.join(root, 'src/atelier/frames/Greeting.frame.tsx')
    writeFileSync(frame, readFileSync(frame, 'utf8') + '// mine\n')
    const second = atelier(root, 'gen-frame', 'src/components/Greeting.tsx')
    expect(second.status).toBe(1)
    expect(out(second)).toContain('Pass --force')
    expect(readFileSync(frame, 'utf8')).toContain('// mine')
    expect(atelier(root, 'gen-frame', 'src/components/Greeting.tsx', '--force').status).toBe(0)
    expect(readFileSync(frame, 'utf8')).not.toContain('// mine')
    // Back to the generated auto frame for the tests that follow.
    rmSync(frame)
    expect(atelier(root, 'init', '--static').status).toBe(0)
  }, 180_000)

  it('scan from a subdirectory works on the project root (C11)', () => {
    const result = atelier(path.join(root, 'src/components'), 'scan', '--ci')
    expect(result.status, out(result)).toBe(0)
    expect(existsSync(path.join(root, 'src/components/atelier'))).toBe(false)
  }, 120_000)
})

describe('signals (C9)', () => {
  async function stopsOnSigterm(args: string[], ready: (log: string) => boolean) {
    const child = spawn(process.execPath, [BIN, ...args], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let log = ''
    child.stdout.on('data', chunk => { log += chunk })
    child.stderr.on('data', chunk => { log += chunk })
    const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
    const deadline = Date.now() + 60_000
    while (!ready(log) && Date.now() < deadline && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 100))
    expect(ready(log), log).toBe(true)
    child.kill('SIGTERM')
    const code = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve('timeout'), 5000))])
    if (code === 'timeout') child.kill('SIGKILL')
    return { code, log }
  }

  it('SIGTERM stops the preview and frees its port', async () => {
    const port = 5200 + Math.floor(Math.random() * 100)
    const { code, log } = await stopsOnSigterm(['preview', '--port', String(port), '--strictPort', '--no-open'], text => text.includes('Workbench:'))
    expect(code, log).toBe(143)
    expect(log).toContain(`http://localhost:${port}/.atelier/index.html`)
    const alive = await fetch(`http://localhost:${port}/`).then(() => true, () => false)
    expect(alive).toBe(false)
  }, 90_000)

  it('serves MCP over stdio from the CLI and stops on SIGTERM (C13)', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js')
    const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', '--root', root], env: env as Record<string, string>, stderr: 'pipe' })
    const client = new Client({ name: 'atelier-test', version: '0.0.0' })
    await client.connect(transport)
    expect(client.getServerVersion()).toEqual(expect.objectContaining({ name: 'atelier', version: packageVersion() }))
    const listed = await client.callTool({ name: 'list_frames', arguments: {} }) as { content: { type: string; text: string }[] }
    expect(listed.content[0].text).toContain('Greeting [Auto]')
    // Frame metadata is read statically from the files: no preview, no module execution.
    const info = await client.callTool({ name: 'get_frame_info', arguments: { frame: 'Greeting' } }) as { content: { type: string; text: string }[] }
    expect(info.content[0].text).toMatch(/File: src\/atelier\/frames\/(auto\/)?Greeting\.frame\.tsx[\s\S]*Category: Auto[\s\S]*States:\n {2}\w+: Greeting /)
    const pid = transport.pid!
    process.kill(pid, 'SIGTERM')
    const deadline = Date.now() + 3000
    let alive = true
    while (alive && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100))
      try { process.kill(pid, 0) } catch { alive = false }
    }
    expect(alive).toBe(false)
    await client.close().catch(() => {})
  }, 60_000)
})
