/**
 * A3/A10 scene dispatch across documents, A11 provider variants, A13
 * viewports, A18 history, and the example app's AddStudent scene end to end.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { REPO, frameLog, liveFrame, shellParams, startWorkbench, type Workbench } from './harness.mts'

let wb: Workbench
before(async () => { wb = await startWorkbench() })
after(async () => { await wb?.close() })

async function sceneLog(page: import('playwright').Page): Promise<string[]> {
  const log = page.locator('[role=log][aria-label="Scene log"]')
  if (!(await log.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Scene log/ }).click()
  await log.waitFor()
  return log.locator('p').allInnerTexts()
}

describe('scenes through the bridge (A10)', () => {
  it('a locale-prefixed <Link> dispatches the outcome declared without the locale; an unmatched anchor is logged as ignored', async () => {
    const { page, context } = await wb.open('?scene=Verify')
    try {
      let { content } = await liveFrame(page)
      await content.getByTestId('plain').click()
      assert.ok((await frameLog(page)).some((line) => /anchor → \/en\/help: ignored: no outcome matches \/en\/help \(candidates: \/login\)/.test(line)))
      assert.ok((await sceneLog(page)).some((line) => /^anchor\s*\/en\/help: ignored: no outcome matches/.test(line)), 'the ignored navigation is visible in the scene log')
      assert.equal(shellParams(page).get('frame'), null)
      await content.getByTestId('link').click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('frame') === 'AuditViewport', null, { timeout: 3000 })
      ;({ content } = await liveFrame(page))
      await content.getByTestId('size').waitFor()
      assert.equal(await page.locator('aside').count(), 1)
    } finally {
      await context.close()
    }
  })

  it('a hand-written three-node scene advances node by node (href with locale, query and [param]; then useSceneOutcome from @iaragerardi/atelier/scene)', async () => {
    const { page, context } = await wb.open('?scene=Steps')
    try {
      let { content } = await liveFrame(page)
      await content.getByText('Step A').waitFor()
      assert.equal(await content.getByTestId('in-scene').innerText(), 'outcomes: next')
      await content.getByTestId('unmatched').click()
      assert.ok((await sceneLog(page)).some((line) => /\/en\/help\/faq: ignored: no outcome matches \/en\/help\/faq \(candidates: \/steps\/\[step\]\)/.test(line)))
      assert.equal(shellParams(page).get('node'), 'a')
      await content.getByTestId('next').click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('node') === 'b', null, { timeout: 5000 })
      ;({ content } = await liveFrame(page))
      await content.getByText('Step B').waitFor()
      // C15: the frame imports the public scene runtime and dispatches an `auto` outcome.
      assert.equal(await content.getByTestId('in-scene').innerText(), 'outcomes: finish')
      await content.getByTestId('auto').click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('node') === 'c', null, { timeout: 5000 })
      ;({ content } = await liveFrame(page))
      await content.getByText('Step C (done)').waitFor()
      const lines = await sceneLog(page)
      assert.ok(lines.some((line) => /^link\s*\/en\/steps\/b\/\?ref=a: dispatched next → node b/.test(line)), lines.join('\n'))
      assert.ok(lines.some((line) => /^dispatch\s*dispatched finish → node c \(AuditStepC · done\)/.test(line)), lines.join('\n'))
    } finally {
      await context.close()
    }
  })

  it('the scene runtime is inert outside a scene', async () => {
    const { page, context } = await wb.open('?frame=AuditStepB&state=default')
    try {
      const { content } = await liveFrame(page)
      assert.equal(await content.getByTestId('in-scene').innerText(), 'standalone')
    } finally {
      await context.close()
    }
  })
})

describe('provider variants (A11)', () => {
  it('a global axis exported by providers.tsx reaches the provider and gets canvas rows', async () => {
    const { page, context } = await wb.open('?frame=AuditLocale&state=default')
    try {
      let { content } = await liveFrame(page)
      assert.equal(await content.getByTestId('greeting').innerText(), 'Hello')
      await page.getByRole('region', { name: 'Variants' }).locator('select').selectOption('es')
      ;({ content } = await liveFrame(page))
      await content.getByText('Hola').waitFor()
      await page.getByRole('button', { name: 'Frames canvas' }).click()
      await page.getByRole('button', { name: 'AuditLocale · default · en' }).waitFor({ timeout: 20000 })
      await page.getByRole('button', { name: 'AuditLocale · default · es' }).waitFor()
    } finally {
      await context.close()
    }
  })
})

describe('viewport (A13)', () => {
  it('meta.viewport sizes the frame document; the toolbar changes it', async () => {
    const { page, context } = await wb.open('?frame=AuditViewport&state=default')
    try {
      let { content } = await liveFrame(page)
      await content.getByText('mobile=true width=390').waitFor()
      await page.getByRole('combobox', { name: 'Viewport' }).selectOption('desktop')
      ;({ content } = await liveFrame(page))
      await content.getByText('mobile=false width=1280').waitFor()
      assert.equal(shellParams(page).get('vp'), 'desktop')
    } finally {
      await context.close()
    }
  })
})

describe('history (A18)', () => {
  it('Back returns to the previous frame; canvas reload keeps the selection', async () => {
    const { page, context } = await wb.open('?frame=AuditLocale&state=default')
    try {
      await page.locator('aside button', { hasText: /^AuditStorage$/ }).click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('frame') === 'AuditStorage')
      await page.goBack()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('frame') === 'AuditLocale')
      assert.equal(await page.locator('aside button[aria-current=true]').innerText(), 'AuditLocale')
      await page.getByRole('button', { name: 'Frames canvas' }).click()
      await page.reload()
      await page.locator('aside').waitFor()
      assert.equal(shellParams(page).get('mode'), 'canvas')
      assert.equal(shellParams(page).get('frame'), 'AuditLocale')
    } finally {
      await context.close()
    }
  })
})

describe('example app', () => {
  let example: Workbench
  before(async () => { example = await startWorkbench({ root: REPO }) })
  after(async () => { await example?.close() })

  it('AddStudent: gate, split button with the real label, outcomes', async () => {
    const { page, context } = await example.open('?scene=AddStudent')
    try {
      let { content } = await liveFrame(page)
      await content.getByText(/not found|404/i).first().waitFor()
      await page.getByRole('region', { name: 'Variants' }).locator('select').selectOption('professor')
      ;({ content } = await liveFrame(page))
      const primary = content.locator('[data-atelier-outcome="success"]')
      await primary.waitFor()
      assert.match(await primary.innerText(), /Get early access/)
      await primary.click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('state') === 'success', null, { timeout: 3000 })
      assert.equal(shellParams(page).get('frame'), 'StatusCard')
      await page.getByRole('button', { name: 'Restart scene' }).click()
      ;({ content } = await liveFrame(page))
      await content.getByRole('button', { name: 'Choose outcome' }).click()
      await content.getByRole('menuitem', { name: /Go to error/ }).click()
      await page.waitForFunction(() => new URLSearchParams(location.search).get('state') === 'error', null, { timeout: 3000 })
    } finally {
      await context.close()
    }
  })
})
