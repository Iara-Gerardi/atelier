#!/usr/bin/env node
// Pack Atelier, install the tarball into fresh Next.js apps and smoke-test what a user gets:
// the tarball, the CLI contract, init/scan, the published types under strict host flags,
// the preview in Chromium, signals and the MCP server.
//
// Usage: node test/pack/pack-smoke.mjs [<atelier-repo>] [--keep]
// Env:   PW_CHROMIUM=<chromium executable>  (default: Playwright's own browser)
//        SMOKE_NEXT=15|16                    (default 15)
//        SMOKE_SKIP_BROWSER=1                (CLI-only run, e.g. on Windows CI)
//
// Exit code = number of failed checks. Checks that depend on work not yet merged are reported
// as PENDING (with the owner) and do not fail the run; they turn into normal checks once the
// feature they need is detected in the package.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const repo = path.resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const keep = process.argv.includes('--keep')
const skipBrowser = process.env.SMOKE_SKIP_BROWSER === '1'
const work = mkdtempSync(path.join(os.tmpdir(), 'atelier-smoke-'))
const isWindows = process.platform === 'win32'
const npm = isWindows ? 'npm.cmd' : 'npm'
const defaultChromium = '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'
const chromiumPath = process.env.PW_CHROMIUM ?? (existsSync(defaultChromium) ? defaultChromium : undefined)

const failures = []
const pending = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `\n     ${String(detail).trim().split('\n').slice(0, 8).join('\n     ')}`}`)
  if (!ok) failures.push(name)
}
/** A check whose feature is owned by another work package and not in the package yet. */
const checkOrPending = (name, ready, owner, ok, detail) => {
  if (ready) return check(name, ok, detail)
  console.log(`PENDING ${name} (needs ${owner}; currently ${ok ? 'passes' : 'fails'})`)
  pending.push(name)
}

// Child env without any model credentials: nothing may leave the machine during the smoke test.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/(_API_KEY|^JEV_API)$/.test(k)))
const run = (cwd, cmd, args, opts = {}) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: 180_000, shell: isWindows, ...opts })
const binOf = dir => path.join(dir, 'node_modules/@iaragerardi/atelier/bin/atelier.mjs')
const atelier = (dir, cwd, ...args) => run(cwd, process.execPath, [binOf(dir), ...args], { shell: false })
const out = r => `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`

// 1. Pack and inspect the tarball --------------------------------------------------------------
const packResult = run(repo, npm, ['pack', '--json', '--pack-destination', work], { timeout: 300_000 })
if (packResult.status !== 0) {
  console.error(out(packResult))
  process.exit(1)
}
const [packed] = JSON.parse(packResult.stdout.slice(packResult.stdout.indexOf('[')))
const tarball = path.join(work, packed.filename)
const files = packed.files.map(f => f.path)
const pkg = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'))
check('package.json declares a license', typeof pkg.license === 'string' && pkg.license.length > 0, pkg.license)
check('tarball ships a LICENSE file', files.some(f => /^LICEN[CS]E/i.test(f)))
const exampleFiles = files.filter(f => f === 'atelier.config.ts' || /^\.atelier\/(mocks|frames|scenes|plans|states|config|generated)\//.test(f) || /^(\.agents|\.github|\.claude|app|components|features|scripts|ai)\//.test(f) || /\.test\.tsx?$/.test(f) || f === '.atelier/tsconfig.json' || f === '.atelier/ai.config.json')
check('tarball ships no example-app files, sources of the Node code or tests', exampleFiles.length === 0, exampleFiles.join(', '))
check('tarball ships the compiled CLI, Vite config and type entries', ['dist/cli.js', 'dist/vite.config.js', 'dist/config.js', 'dist/config.d.ts', 'dist/types.d.ts', 'dist/scene.d.ts', 'dist/workbench/workbench.css'].every(f => files.includes(f)))
const exportTargets = []
const collect = value => typeof value === 'string' ? exportTargets.push(value) : Object.values(value ?? {}).forEach(collect)
collect(pkg.exports)
check('exports point at shipped JS / .d.ts, never raw .ts', exportTargets.length > 0 && exportTargets.every(t => !/[^d]\.tsx?$/.test(t) && files.includes(t.replace(/^\.\//, ''))), exportTargets.join(' '))
check('package is ESM ("type": "module")', pkg.type === 'module')
const runtimeDeps = Object.keys(pkg.dependencies ?? {})
const forbidden = ['next', 'react', 'react-dom', '@next/env', 'tsx', 'ai', 'playwright', '@modelcontextprotocol/sdk', 'tailwindcss', '@tailwindcss/postcss', '@opentelemetry/api-logs', '@opentelemetry/instrumentation', '@opentelemetry/sdk-logs', '@vercel/otel', '@ai-sdk/devtools']
check('host-owned, optional or unused packages are not hard dependencies', !runtimeDeps.some(d => forbidden.includes(d)), runtimeDeps.filter(d => forbidden.includes(d)).join(', '))
check('react and react-dom are peer dependencies', ['react', 'react-dom'].every(name => pkg.peerDependencies?.[name]))

// 2. Fixture apps ----------------------------------------------------------------------------------
const nextVersion = process.env.SMOKE_NEXT === '16' ? '^16' : '^15.5.0'
function fixture(name, { src, alias, extraDev = {} }) {
  const dir = path.join(work, name)
  const base = src ? 'src/' : ''
  const write = (file, text) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text) }
  write('package.json', JSON.stringify({ name, private: true, dependencies: { next: nextVersion, react: '^19.1.0', 'react-dom': '^19.1.0' },
    devDependencies: { typescript: '^5', '@types/node': '^22', '@types/react': '^19', '@types/react-dom': '^19', tailwindcss: '^4', '@tailwindcss/postcss': '^4', ...extraDev } }, null, 2))
  write('tsconfig.json', JSON.stringify({ compilerOptions: {
    target: 'ES2017', lib: ['dom', 'dom.iterable', 'esnext'], strict: true, noEmit: true, skipLibCheck: true, module: 'esnext', moduleResolution: 'bundler',
    jsx: 'preserve', isolatedModules: true, esModuleInterop: true, resolveJsonModule: true,
    // Common strict flags in real apps: Atelier must not leak its own sources into the host's type-check.
    exactOptionalPropertyTypes: true, noPropertyAccessFromIndexSignature: true, noUncheckedIndexedAccess: true,
    paths: { [`${alias}/*`]: [`./${base}*`] } }, include: ['**/*.ts', '**/*.tsx'], exclude: ['node_modules'] }, null, 2))
  write('postcss.config.mjs', "export default { plugins: { '@tailwindcss/postcss': {} } }\n")
  write(`${base}app/globals.css`, '@import "tailwindcss";\n')
  write(`${base}app/layout.tsx`, "import './globals.css'\nexport default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang=\"en\"><body>{children}</body></html> }\n")
  write(`${base}app/page.tsx`, `import { Greeting } from '${alias}/components/Greeting'\nimport Link from 'next/link'\nexport default function Home() { return <main><Greeting name="Ada" /><Link href="/about">About</Link></main> }\n`)
  write(`${base}app/about/page.tsx`, "import Link from 'next/link'\nexport default function About() { return <main><h1>About us</h1><Link href=\"/\">Home</Link></main> }\n")
  write(`${base}components/Greeting.tsx`, "export function Greeting({ name, tone = 'casual' }: { name: string; tone?: 'formal' | 'casual' }) {\n  return <h1 className=\"font-bold\">{tone === 'formal' ? 'Good day' : 'Hi'}, {name}</h1>\n}\n")
  const r = run(dir, npm, ['install', '--no-audit', '--no-fund'], { timeout: 600_000 })
  const r2 = run(dir, npm, ['install', '-D', tarball, '--no-audit', '--no-fund'], { timeout: 600_000 })
  check(`[${name}] npm install`, r.status === 0 && r2.status === 0, out(r) + out(r2))
  const nested = path.join(dir, 'node_modules/@iaragerardi/atelier/node_modules')
  check(`[${name}] no duplicate react/next nested under atelier`, !['react', 'react-dom', 'next'].some(p => existsSync(path.join(nested, p))))
  return { dir, base }
}

async function waitFor(predicate, ms) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return predicate()
}

function startPreview(dir, port) {
  const child = spawn(process.execPath, [binOf(dir), 'preview', '--port', String(port), '--strictPort', '--no-open'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = { child, log: '' }
  child.stdout.on('data', d => { state.log += d })
  child.stderr.on('data', d => { state.log += d })
  return state
}

async function stopPreview(preview, port) {
  preview.child.kill('SIGTERM')
  await waitFor(() => preview.child.exitCode !== null || preview.child.signalCode !== null, 5000)
  const alive = await fetch(`http://localhost:${port}/`).then(() => true, () => false)
  if (alive || preview.child.exitCode === null) preview.child.kill('SIGKILL')
  return !alive
}

async function smoke(name, opts) {
  const { dir, base } = fixture(name, opts)
  const atelierDir = path.join(dir, base, 'atelier')
  const types = readFileSync(path.join(dir, 'node_modules/@iaragerardi/atelier/dist/types.d.ts'), 'utf8')
  const genericAxes = /interface Register\b/.test(types)
  const workbench = path.join(dir, 'node_modules/@iaragerardi/atelier/.atelier')
  const workbenchText = readdirSync(workbench, { recursive: true }).map(String).filter(f => /\.tsx?$/.test(f)).map(f => readFileSync(path.join(workbench, f), 'utf8')).join('\n')
  const frameHost = /postMessage/.test(workbenchText) && /iframe/i.test(workbenchText) && /atelier init/.test(workbenchText)

  // CLI contract
  let r = atelier(dir, dir, '--help'); check(`[${name}] --help exits 0`, r.status === 0 && /Commands:/.test(r.stdout), out(r))
  r = atelier(dir, dir, 'bogus'); check(`[${name}] unknown command exits 2 and says so on stderr`, r.status === 2 && /unknown command/i.test(r.stderr) && !r.stdout, out(r))
  r = atelier(dir, dir, '--version'); check(`[${name}] --version prints the package version`, r.status === 0 && r.stdout.trim() === pkg.version, out(r))
  for (const cmd of ['init', 'preview', 'scan', 'coverage', 'catalog', 'setup', 'mcp', 'gen-frame', 'gen-scene']) {
    r = atelier(dir, dir, cmd, '--help')
    check(`[${name}] ${cmd} --help exits 0 without side effects`, r.status === 0 && r.stdout.includes(`npx atelier ${cmd}`) && !/TypeError|ERR_|npm run/.test(out(r)) && !existsSync(atelierDir), out(r))
  }

  // Preview before init: guidance instead of an empty canvas, no files written.
  if (!skipBrowser) {
    const port = 5300 + Math.floor(Math.random() * 200)
    const preview = startPreview(dir, port)
    const ready = await waitFor(() => /Workbench:/.test(preview.log), 60_000)
    check(`[${name}] preview before init points at \`npx atelier init\``, ready && /npx atelier init/.test(preview.log), preview.log)
    check(`[${name}] preview before init writes nothing`, !existsSync(atelierDir))
    if (ready) {
      const html = await fetch(`http://localhost:${port}/.atelier/index.html`).then(res => res.status, () => 0)
      check(`[${name}] empty workbench serves`, html === 200, `GET /.atelier/index.html -> ${html}`)
    }
    if (ready && frameHost) {
      const require = createRequire(path.join(repo, 'package.json'))
      const { chromium } = require('playwright')
      const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath } : {})
      const page = await browser.newPage()
      await page.goto(`http://localhost:${port}/.atelier/index.html`)
      const card = await page.getByText('npx atelier init').first().waitFor({ timeout: 20_000 }).then(() => true, () => false)
      check(`[${name}] empty workbench shows \`npx atelier init\``, card, (await page.locator('body').innerText()).slice(0, 300))
      await browser.close()
    } else checkOrPending(`[${name}] empty workbench shows \`npx atelier init\``, frameHost, 'R1 empty-state card in PreviewShell', false)
    await stopPreview(preview, port)
  }

  // init: default (no key => local), then --static
  r = atelier(dir, dir, 'init'); check(`[${name}] init without flags succeeds and stays local (no model without consent)`, r.status === 0 && /Local analysis only/.test(out(r)), out(r))
  r = atelier(dir, dir, 'init', '--static'); check(`[${name}] init --static succeeds`, r.status === 0, out(r))
  r = atelier(dir, dir, 'scan', '--ci'); check(`[${name}] scan --ci exits 0`, r.status === 0, out(r))
  r = atelier(dir, path.join(dir, base, 'components'), 'scan')
  check(`[${name}] scan from a subdirectory uses the project root`, r.status === 0 && !existsSync(path.join(dir, base, 'components/atelier')), out(r))
  check(`[${name}] scan prints the real generated path`, out(r).includes(`${base}atelier/generated/`), out(r))
  r = atelier(dir, dir, 'gen-frame', '--src', `${base}components/Greeting.tsx`, '--preview')
  check(`[${name}] gen-frame --preview works on a ${base || 'root '}components file with the project alias`, r.status === 0 && /Greeting\.frame\.tsx/.test(out(r)), out(r))
  r = atelier(dir, dir, 'setup'); check(`[${name}] setup without --provider exits 2 and writes nothing`, r.status === 2 && !existsSync(path.join(atelierDir, 'ai.config.json')), out(r))

  // Broken import: scan must fail instead of saying "clean".
  writeFileSync(path.join(dir, base, 'components/Broken.tsx'), `import { Missing } from '${opts.alias}/components/Missing'\nexport function Broken() { return <Missing /> }\n`)
  writeFileSync(path.join(atelierDir, 'frames/Broken.frame.tsx'), `import { Broken } from '${opts.alias}/components/Broken'\nexport const meta = { name: 'BrokenFrame', category: 'Manual' }\nexport default { default: { render: () => <Broken /> } }\n`)
  r = atelier(dir, dir, 'scan', '--ci')
  check(`[${name}] scan --ci fails on an unresolvable frame import`, r.status === 1 && /unresolved-import[\s\S]*components\/Missing/.test(out(r)), out(r))

  // Public types: config + a frame without axes (strict host flags), then one bound to a project axis.
  writeFileSync(path.join(dir, 'atelier.config.ts'), "import { defineAtelierConfig } from '@iaragerardi/atelier/config'\nexport default defineAtelierConfig({ scanOnChange: true })\n")
  writeFileSync(path.join(atelierDir, 'frames/Plain.frame.tsx'), `import { Greeting } from '${opts.alias}/components/Greeting'
import type { ComponentState, FrameMeta } from '@iaragerardi/atelier/types'
export const meta: FrameMeta = { name: 'PlainGreeting', category: 'Manual' }
const states: Record<string, ComponentState> = { default: { render: () => <Greeting name="plain" /> } }
export default states
`)
  const tscBroken = ['components/Broken.tsx', path.relative(dir, path.join(atelierDir, 'frames/Broken.frame.tsx'))]
  const tsc = () => {
    const result = run(dir, process.execPath, [path.join(dir, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'tsconfig.json'], { shell: false })
    // The deliberately broken files above are expected to fail; anything else is a real error.
    const lines = out(result).split('\n').filter(line => /error TS/.test(line) && !tscBroken.some(file => line.includes(file.replaceAll('\\', '/')) || line.includes(`${base}${file}`)))
    return { ok: lines.length === 0, detail: lines.join('\n') || out(result) }
  }
  let typed = tsc()
  check(`[${name}] host tsc passes with Atelier installed (strict flags, config + frame)`, typed.ok, typed.detail)
  check(`[${name}] host tsc never compiles Atelier sources`, !/node_modules\/@iaragerardi\/atelier\/[^ ]*\.tsx?\(/.test(typed.detail), typed.detail)
  writeFileSync(path.join(atelierDir, 'variants.ts'), "export const variantAxes = { locale: { label: 'Locale', description: 'UI language', default: 'en', values: [{ value: 'en', label: 'English', description: 'English' }, { value: 'es', label: 'Español', description: 'Spanish' }] } } as const\n")
  writeFileSync(path.join(atelierDir, 'frames/Manual.frame.tsx'), `import { Greeting } from '${opts.alias}/components/Greeting'
import type { ComponentState, FrameMeta } from '@iaragerardi/atelier/types'
export const meta: FrameMeta<'locale'> = { name: 'ManualGreeting', category: 'Manual', variants: ['locale'] }
const states: Record<string, ComponentState<'locale'>> = { default: { render: ({ variants }) => <Greeting name={'manual-' + variants.locale} /> } }
export default states
`)
  typed = tsc()
  checkOrPending(`[${name}] host tsc passes for a frame bound to a project axis`, genericAxes, 'R1 C4 (Register-augmentable axis types)', typed.ok, typed.detail)
  rmSync(path.join(dir, base, 'components/Broken.tsx'))
  const brokenFrame = path.join(atelierDir, 'frames/Broken.frame.tsx')
  const brokenSource = readFileSync(brokenFrame, 'utf8')
  rmSync(brokenFrame)

  if (skipBrowser) return

  // Preview: starts, serves the workbench, renders frames, and dies with its CLI process.
  const port = 5300 + Math.floor(Math.random() * 200)
  const preview = startPreview(dir, port)
  const ready = await waitFor(() => /Workbench:/.test(preview.log), 60_000)
  check(`[${name}] preview starts`, ready, preview.log)
  check(`[${name}] preview log has no Vite config warnings`, !/\(!\)|configLoader/.test(preview.log), preview.log)
  if (ready) {
    const printed = preview.log.match(/Workbench:\s+(\S+)/)?.[1]
    const workbenchPage = printed ? await fetch(printed).then(res => res.status, () => 0) : 0
    check(`[${name}] the printed workbench URL serves the workbench`, workbenchPage === 200, `${printed} -> ${workbenchPage}`)
    const rootPage = await fetch(`http://localhost:${port}/`, { redirect: 'manual' }).catch(() => null)
    check(`[${name}] / redirects to the workbench`, rootPage?.status === 302 && rootPage.headers.get('location')?.startsWith('/.atelier/index.html'), `GET / -> ${rootPage?.status}`)
    const require = createRequire(path.join(repo, 'package.json'))
    const { chromium } = require('playwright')
    const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath } : {})
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const textIn = async (text) => {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        for (const frame of page.frames()) {
          if (await frame.getByText(text).first().isVisible().catch(() => false)) return true
        }
        await page.waitForTimeout(250)
      }
      return false
    }
    await page.goto(`http://localhost:${port}/.atelier/index.html?frame=ManualGreeting&state=default`)
    const rendered = await textIn('manual-en')
    const relevant = errors.filter(message => !/Missing/.test(message))
    check(`[${name}] workbench renders a hand-written frame with a project axis`, rendered && relevant.length === 0, relevant.join('\n') + (await page.locator('body').innerText()).slice(0, 300))
    check(`[${name}] generated frames are listed`, await page.getByText('Greeting', { exact: true }).first().isVisible().catch(() => false))
    const fontWeight = await page.locator('h1', { hasText: 'manual-en' }).first().evaluate(node => getComputedStyle(node).fontWeight).catch(() => '')
    const styledInFrames = fontWeight === '700' || (await Promise.all(page.frames().map(frame => frame.locator('h1', { hasText: 'manual-en' }).first().evaluate(node => getComputedStyle(node).fontWeight).catch(() => '')))).includes('700')
    check(`[${name}] host Tailwind applies inside frames (host PostCSS config)`, styledInFrames, `font-weight: ${fontWeight}`)
    // A broken frame must not take the shell down (one module per frame / frame host).
    writeFileSync(brokenFrame, brokenSource)
    await page.waitForTimeout(2000)
    // The new frame file triggers a full reload; navigate after it settled.
    await page.goto(`http://localhost:${port}/.atelier/index.html?frame=PlainGreeting&state=default`).catch(() => page.waitForTimeout(1000))
    await page.goto(`http://localhost:${port}/.atelier/index.html?frame=PlainGreeting&state=default`)
    const others = await textIn('Hi, plain')
    checkOrPending(`[${name}] one unresolvable frame import does not blank other frames`, frameHost, 'R1 frame host (lazy per-frame modules)', others, (await page.locator('body').innerText()).slice(0, 300))
    rmSync(brokenFrame)
    await page.waitForTimeout(1000)
    await browser.close()

    // MCP from the installed package, against the running preview (first fixture only).
    if (opts.mcp) {
      const sdk = path.join(repo, 'node_modules/@modelcontextprotocol/sdk/dist/esm')
      const { Client } = await import(path.join(sdk, 'client/index.js'))
      const { StdioClientTransport } = await import(path.join(sdk, 'client/stdio.js'))
      const transport = new StdioClientTransport({ command: process.execPath, args: [binOf(dir), 'mcp'], cwd: dir, env: { ...env, ...(chromiumPath ? { ATELIER_CHROMIUM_PATH: chromiumPath } : {}) }, stderr: 'pipe' })
      const client = new Client({ name: 'pack-smoke', version: '0' })
      try {
        await client.connect(transport)
        check(`[${name}] mcp reports the package version`, client.getServerVersion()?.version === pkg.version, JSON.stringify(client.getServerVersion()))
        const listed = await client.callTool({ name: 'list_frames', arguments: {} })
        check(`[${name}] mcp list_frames sees the live preview`, /ManualGreeting \[Manual\]/.test(listed.content?.[0]?.text ?? ''), JSON.stringify(listed).slice(0, 400))
        const nav = await client.callTool({ name: 'navigate_to_frame', arguments: { frame: 'ManualGreeting', state: 'default' } })
        const text = nav.content?.find(item => item.type === 'text')?.text ?? ''
        check(`[${name}] mcp navigate_to_frame returns a screenshot and the rendered text`, !nav.isError && nav.content?.some(item => item.type === 'image' && item.mimeType === 'image/png') && /manual-en/.test(text), JSON.stringify(nav).slice(0, 600))
      } catch (error) {
        check(`[${name}] mcp works from the installed package`, false, String(error))
      } finally {
        await client.close().catch(() => {})
      }
    }
  }
  const stopped = await stopPreview(preview, port)
  check(`[${name}] SIGTERM to the CLI also stops the dev server`, stopped)
}

await smoke('flat-at-alias', { src: false, alias: '@', mcp: true, extraDev: { '@modelcontextprotocol/sdk': '^1.29.0', playwright: '^1.59.0' } })
await smoke('src-tilde-alias', { src: true, alias: '~' })
console.log(`\n${failures.length} failed check(s), ${pending.length} pending on other work packages. Work dir: ${work}`)
if (failures.length) console.log(`Failed:\n  ${failures.join('\n  ')}`)
if (!keep) rmSync(work, { recursive: true, force: true })
process.exit(Math.min(failures.length, 255))
