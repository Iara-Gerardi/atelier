/**
 * Overview thumbnails (A6, A7, A12, A14, I2): captured by fresh frame
 * documents, settled with the live frame's signal, classified like the live
 * frame, prioritized by what is in view, invalidated per frame.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Page } from 'playwright'
import { REPO, settledOutcome, startWorkbench, type Workbench } from './harness.mts'

const thumb = (page: Page, label: string) => page.locator(`[data-atelier-thumb="${label}"]`)
const finalThumb = (page: Page, label: string, timeout = 60000) =>
  page.locator(`[data-atelier-thumb="${label}"][data-atelier-final]`).waitFor({ timeout })

/** Average color of an element's screenshot, decoded in the page. */
async function averageColor(page: Page, label: string): Promise<[number, number, number]> {
  const png = (await thumb(page, label).locator('svg').screenshot()).toString('base64')
  return page.evaluate(async (data) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, image.width, image.height).data
    const sum = [0, 0, 0]
    for (let i = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += pixels[i + c]
    const n = pixels.length / 4
    return sum.map((v) => Math.round(v / n)) as [number, number, number]
  }, png)
}

let wb: Workbench
before(async () => { wb = await startWorkbench() })
after(async () => { await wb?.close() })

describe('overview thumbnails', () => {
  it('reveals at once, captures the focused frame first, and matches the live frame (A6, A7, A12, A14)', async () => {
    const { page, context } = await wb.open('?mode=canvas')
    try {
      // A12: the canvas is navigable before any capture finishes.
      await page.getByRole('toolbar', { name: 'Canvas zoom controls' }).waitFor({ timeout: 5000 })
      await page.locator('aside button', { hasText: /^AuditCapture$/ }).click()

      const en = (state: string) => `AuditCapture · ${state} · en`
      for (const state of ['slow', 'lateError', 'image', 'canvas', 'leak', 'history', 'innocent', 'cssInJs', 'red', 'blue', 'readySignal']) {
        await finalThumb(page, en(state))
      }
      // A12: the cells in view (the focused set) are captured before the rest of the canvas.
      const order = Object.keys(await page.evaluate(() => (window as unknown as { __atelierCaptures: () => Record<string, number> }).__atelierCaptures()))
      const lastFocused = Math.max(...order.map((key, index) => (key.includes('::AuditCapture::') && !key.includes('::ticking::') ? index : -1)))
      const othersBefore = order.slice(0, lastFocused).filter((key) => !key.includes('::AuditCapture::')).length
      assert.ok(othersBefore <= 8, `only the few cells started before the focus settled may precede it (of ~70 others) (got ${othersBefore})`)

      // A6: late content, late errors, late images and an explicit ready signal are waited for.
      await thumb(page, en('slow')).getByText('Loaded content').waitFor({ timeout: 1000 })
      await thumb(page, en('readySignal')).getByText('Loaded content').waitFor({ timeout: 1000 })
      assert.equal(await thumb(page, en('lateError')).getAttribute('data-atelier-outcome'), 'app-error')
      await thumb(page, en('lateError')).getByText('Failed to load channels').first().waitFor({ timeout: 1000 })
      assert.ok(await thumb(page, en('image')).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth > 0))

      // A14: canvas pixels, runtime CSS-in-JS and per-cell SVG ids.
      const src = await thumb(page, en('canvas')).locator('img').getAttribute('src')
      assert.match(src ?? '', /^data:image\/png/)
      const red = await page.evaluate(async (data) => {
        const image = new Image()
        image.src = data
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')!
        context.drawImage(image, 0, 0)
        return context.getImageData(10, 10, 1, 1).data[0]
      }, src!)
      assert.equal(red, 200, 'the canvas thumbnail keeps its pixels')
      assert.equal(await thumb(page, en('cssInJs')).locator('.cij').evaluate((el) => getComputedStyle(el).color), 'rgb(1, 2, 3)')
      const [redColor, blueColor] = [await averageColor(page, en('red')), await averageColor(page, en('blue'))]
      assert.ok(redColor[0] > 200 && redColor[2] < 60, `red gradient keeps its color (${redColor})`)
      assert.ok(blueColor[2] > 200 && blueColor[0] < 60, `blue gradient keeps its color (${blueColor})`)

      // A7: a leaking task does not contaminate the others; a history change does not interrupt the next one.
      assert.equal(await page.getByText('LEAKED TOAST').count(), await page.locator('[data-atelier-thumb^="AuditCapture · leak"]').getByText('LEAKED TOAST').count())
      assert.equal(await thumb(page, en('innocent')).getAttribute('data-atelier-outcome'), 'ready')
      assert.equal(await thumb(page, en('history')).getAttribute('data-atelier-outcome'), 'ready')

      // A6: a document that never settles is waiting, retried, never cached, and offers Retry.
      const ticking = page.locator(`[data-atelier-thumb="${en('ticking')}"]`)
      await page.locator('div', { has: ticking }).getByRole('button', { name: 'Retry' }).first().waitFor({ timeout: 60000 })
      assert.equal(await ticking.getAttribute('data-atelier-outcome'), 'waiting')
      assert.equal(await ticking.getAttribute('data-atelier-final'), null)
      const captures = await page.evaluate(() => (window as unknown as { __atelierCaptures: () => Record<string, number> }).__atelierCaptures())
      const tickingKey = Object.keys(captures).find((key) => key.includes('::AuditCapture::ticking::locale=en'))!
      assert.equal(captures[tickingKey], 3, 'captured once and retried twice')
    } finally {
      await context.close()
    }
  })

  it('classifies a throwing frame and a late error the same in the thumbnail and the live frame (I2)', async () => {
    const { page, context } = await wb.open('?mode=canvas')
    try {
      await page.locator('aside button', { hasText: /^AuditThrow$/ }).click()
      await finalThumb(page, 'AuditThrow · inrender · en')
      await finalThumb(page, 'AuditThrow · child · en')
      const thumbs = [
        await thumb(page, 'AuditThrow · inrender · en').getAttribute('data-atelier-outcome'),
        await thumb(page, 'AuditThrow · child · en').getAttribute('data-atelier-outcome'),
      ]
      assert.deepEqual(thumbs, ['render-error', 'render-error'])
      for (const [frame, state, kind] of [['AuditThrow', 'inrender', 'render-error'], ['AuditCapture', 'lateError', 'app-error']]) {
        const live = await wb.open(`?frame=${frame}&state=${state}`)
        try {
          assert.equal(await settledOutcome(live.page), kind, `${frame}/${state} live`)
        } finally {
          await live.context.close()
        }
      }
    } finally {
      await context.close()
    }
  })
})

describe('per-frame invalidation (A12)', () => {
  const root = path.join(REPO, 'test/fixtures', `.tmp-hmr-${process.pid}`)
  let local: Workbench
  before(async () => {
    await rm(root, { recursive: true, force: true })
    await cp(path.join(REPO, 'test/fixtures/e2e-app'), root, { recursive: true })
    await rm(path.join(root, 'atelier/scenes'), { recursive: true, force: true })
    await mkdir(path.join(root, 'frames'), { recursive: true })
    await writeFile(path.join(root, 'atelier.config.ts'), "export default { framesDir: 'frames', globalCss: 'app/globals.css', scanOnChange: false }\n")
    for (const name of ['One', 'Two', 'Three']) {
      await writeFile(path.join(root, 'frames', `${name}.frame.tsx`), `export const meta = { name: '${name}', category: 'Hmr' }\nexport default { default: { render: () => <p>${name} v1</p> } }\n`)
    }
    local = await startWorkbench({ root })
  })
  after(async () => {
    await local?.close()
    await rm(root, { recursive: true, force: true })
  })

  it('editing one frame file recaptures only that frame', async () => {
    const { page, context } = await local.open('?mode=canvas')
    try {
      for (const name of ['One', 'Two', 'Three']) await finalThumb(page, `${name} · default · en`)
      const before = await page.evaluate(() => (window as unknown as { __atelierCaptures: () => Record<string, number> }).__atelierCaptures())
      await writeFile(path.join(root, 'frames', 'Two.frame.tsx'), "export const meta = { name: 'Two', category: 'Hmr' }\nexport default { default: { render: () => <p>Two v2</p> } }\n")
      await thumb(page, 'Two · default · en').getByText('Two v2').waitFor({ timeout: 30000 })
      await page.waitForTimeout(1500)
      const afterEdit = await page.evaluate(() => (window as unknown as { __atelierCaptures: () => Record<string, number> }).__atelierCaptures())
      const added = Object.keys(afterEdit).filter((key) => !(key in before))
      assert.ok(added.length >= 2 && added.every((key) => key.includes('::Two::')), `only Two is captured again: ${added.join(', ')}`)
      await thumb(page, 'One · default · en').getByText('One v1').waitFor({ timeout: 1000 })
    } finally {
      await context.close()
    }
  })
})
