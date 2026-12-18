import { existsSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { atelierDir } from '../ai/tools/layout'
import { clearPreviewState, writePreviewState, WORKBENCH_PATH } from '../ai/tools/preview-target'
import { atelierViteConfig } from './cli/vite-config'

/**
 * `atelier preview`: run the Vite workbench server in this process. Being
 * in-process (not a child `vite` process) means SIGINT/SIGTERM/SIGHUP close the
 * server and nothing is orphaned when an IDE, `concurrently` or CI stops the CLI.
 */
async function main(): Promise<void> {
  const started = performance.now()
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      port: { type: 'string' },
      strictPort: { type: 'boolean' },
      open: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      host: { type: 'string' },
      root: { type: 'string' },
    },
  })
  const root = path.resolve(values.root ?? process.env.ATELIER_ROOT ?? process.cwd())
  process.env.ATELIER_ROOT = root
  const port = values.port === undefined ? undefined : Number(values.port)
  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) {
    console.error(`atelier preview: invalid --port "${values.port}".`)
    process.exitCode = 2
    return
  }
  const open = values['no-open'] ? false : values.open ?? (Boolean(process.stdout.isTTY) && !process.env.CI)
  if (values.host) {
    console.warn(`[atelier] Listening on ${values.host}: anyone who can reach this address can load your project's code through the preview.`)
  }

  const { createServer } = await import('vite')
  const server = await createServer({
    ...atelierViteConfig(),
    root,
    mode: 'development',
    server: {
      ...(port !== undefined ? { port } : {}),
      ...(values.strictPort ? { strictPort: true } : {}),
      ...(values.host ? { host: values.host } : {}),
      open: open ? WORKBENCH_PATH : false,
    },
  })

  let closing = false
  const shutdown = async (signal: NodeJS.Signals) => {
    if (closing) return
    closing = true
    clearPreviewState(root)
    await Promise.race([server.close(), new Promise(resolve => setTimeout(resolve, 3000))])
    // Conventional 128 + signal number, the same code Vite uses for SIGTERM.
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 } as Record<string, number>)[signal])
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void shutdown(signal))
  process.on('exit', () => clearPreviewState(root))

  await server.listen()
  const urls = server.resolvedUrls
  const local = urls?.local[0]?.replace(/\/+$/, '')
  const info = server.config.logger.info
  info(`\n  Atelier ready in ${Math.round(performance.now() - started)} ms\n`)
  for (const url of urls?.local ?? []) info(`  ➜  Workbench: ${url.replace(/\/+$/, '')}${WORKBENCH_PATH}`)
  for (const url of urls?.network ?? []) info(`  ➜  Network:   ${url.replace(/\/+$/, '')}${WORKBENCH_PATH}`)
  if (!urls?.network.length) info('  ➜  Network:   not exposed (use --host to expose)')
  if (local) await writePreviewState(root, { url: local, pid: process.pid })
  if (!existsSync(atelierDir(root))) info('\n  No atelier/ folder yet. Run `npx atelier init` to generate previews for this project.')
  if (process.stdin.isTTY) server.bindCLIShortcuts({ print: false })
}

main().catch(error => {
  console.error(`atelier preview failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
