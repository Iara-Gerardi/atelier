import type { Browser } from 'playwright'
import { loadOptional } from './optional'

/**
 * Launch headless Chromium through the optional `playwright` peer.
 * `ATELIER_CHROMIUM_PATH` points at an existing Chromium/Chrome binary when
 * Playwright's own browser download is not available.
 */
export async function launchChromium(feature: string): Promise<Browser> {
  const { chromium } = await loadOptional<typeof import('playwright')>('playwright', feature)
  const executablePath = process.env.ATELIER_CHROMIUM_PATH || undefined
  try {
    return await chromium.launch({ headless: true, executablePath })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Executable doesn't exist|browserType\.launch/.test(message) && !executablePath) {
      throw new Error(`${feature} needs a Chromium build for Playwright. Run \`npx playwright install chromium\`, or set ATELIER_CHROMIUM_PATH to an installed Chrome/Chromium.\n${message.split('\n')[0]}`)
    }
    throw error
  }
}
