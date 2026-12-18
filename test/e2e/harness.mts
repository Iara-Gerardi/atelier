/**
 * Shared setup for the browser e2e tests: starts the preview (Vite, using
 * the real `vite.atelier.config.ts`) for a project root and launches Chromium.
 */
import { createServer, type Plugin, type ViteDevServer } from 'vite'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const FIXTURE_APP = path.join(REPO, 'test/fixtures/e2e-app')
const CHROMIUM = process.env.ATELIER_CHROMIUM ?? '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'

export interface Workbench {
  url: string
  server: ViteDevServer
  browser: Browser
  /** Requests that reached the test backend middleware (`/backend/*`). */
  backendHits: string[]
  open(query: string, options?: { viewport?: { width: number; height: number } }): Promise<{ page: Page; context: BrowserContext; logs: string[] }>
  close(): Promise<void>
}

/** A fake "backend" mounted on the dev server so tests can prove nothing reaches it. */
function backendPlugin(hits: string[]): Plugin {
  return {
    name: 'atelier-e2e-backend',
    configureServer(server) {
      server.middlewares.use('/backend', (req, res) => {
        hits.push(`${req.method} ${req.url}`)
        res.setHeader('content-type', 'application/json')
        res.end('{"n":99}')
      })
      // A 1×1 PNG served after `?ms=` (A6: images that arrive late).
      server.middlewares.use('/slow-image.png', (req, res) => {
        const ms = Number(new URL(req.url ?? '', 'http://x').searchParams.get('ms') ?? 0)
        setTimeout(() => {
          res.setHeader('content-type', 'image/png')
          res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'))
        }, ms)
      })
    },
  }
}

export async function startWorkbench(options: { root?: string; crossOriginFrames?: boolean } = {}): Promise<Workbench> {
  const root = options.root ?? FIXTURE_APP
  process.chdir(root)
  process.env.ATELIER_SCAN = '0'
  const backendHits: string[] = []
  const port = 5200 + Math.floor(Math.random() * 90)
  // Shell on localhost, frames on 127.0.0.1: another site, so another process.
  if (options.crossOriginFrames) process.env.VITE_ATELIER_FRAME_ORIGIN = `http://127.0.0.1:${port}`
  else delete process.env.VITE_ATELIER_FRAME_ORIGIN
  const server = await createServer({
    configFile: path.join(REPO, 'vite.atelier.config.ts'),
    cacheDir: path.join(os.tmpdir(), `atelier-e2e-vite-${path.basename(root)}-${process.pid}`),
    logLevel: 'error',
    plugins: [backendPlugin(backendHits)],
    server: { port, strictPort: true, open: false, forwardConsole: false, host: '127.0.0.1', fs: { strict: false } },
  })
  await server.listen()
  const address = server.httpServer!.address() as { port: number }
  const url = `http://${options.crossOriginFrames ? 'localhost' : '127.0.0.1'}:${address.port}/.atelier/index.html`
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--disable-background-networking', '--disable-component-update', '--no-default-browser-check'] })
  return {
    url, server, browser, backendHits,
    async open(query, openOptions = {}) {
      const context = await browser.newContext({ viewport: openOptions.viewport ?? { width: 1366, height: 850 } })
      const page = await context.newPage()
      const logs: string[] = []
      page.on('console', (message) => logs.push(`[${message.type()}] ${message.text().slice(0, 300)}`))
      page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message.slice(0, 300)}`))
      await page.goto(url + query)
      await page.locator('aside').waitFor({ timeout: 30000 })
      return { page, context, logs }
    },
    async close() {
      await browser.close()
      await server.close()
    },
  }
}

/** The live frame document of the page (the iframe rendered by FrameHost). */
export async function liveFrame(page: Page) {
  const host = page.locator('iframe[data-atelier-frame-host]')
  await host.waitFor({ timeout: 20000 })
  const handle = await host.elementHandle()
  const frame = await handle!.contentFrame()
  return { host, frame: frame!, content: page.frameLocator('iframe[data-atelier-frame-host]') }
}

/** Wait until the frame reports a settled outcome and return its kind. */
export async function settledOutcome(page: Page, timeout = 15000): Promise<string> {
  const host = page.locator('iframe[data-atelier-frame-host][data-atelier-settled]')
  await host.waitFor({ timeout })
  return (await host.getAttribute('data-atelier-outcome'))!
}

export async function outcome(page: Page): Promise<string> {
  return (await page.locator('iframe[data-atelier-frame-host]').getAttribute('data-atelier-outcome'))!
}

export async function waitForOutcome(page: Page, kind: string, timeout = 15000): Promise<void> {
  await page.locator(`iframe[data-atelier-frame-host][data-atelier-outcome="${kind}"]`).waitFor({ timeout })
}

/** True when the sidebar button with this text is what is under the pointer at its own center. */
export async function sidebarIsHittable(page: Page, label: string): Promise<boolean> {
  return page.evaluate((text) => {
    const button = [...document.querySelectorAll('aside button')].find((b) => b.textContent === text)
    if (!button) return false
    const rect = button.getBoundingClientRect()
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button
  }, label)
}

/** Open the frame log panel and return its lines. */
export async function frameLog(page: Page): Promise<string[]> {
  const log = page.locator('[role=log][aria-label="Frame log"]')
  if (!(await log.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Log/ }).click()
  await log.waitFor()
  return log.locator('p').allInnerTexts()
}

/** Current shell query parameters. */
export function shellParams(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams
}
