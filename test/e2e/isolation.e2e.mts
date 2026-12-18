/**
 * A1, A8, A15, A16, A17: hostile frames cannot block, restyle or leak into
 * the workbench shell.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { frameLog, liveFrame, sidebarIsHittable, shellParams, startWorkbench, type Workbench } from './harness.mts'

let wb: Workbench
before(async () => { wb = await startWorkbench() })
after(async () => { await wb?.close() })

const HOSTILE = ['portal', 'controlled', 'dialog', 'focusTrap', 'keySwallow', 'alert', 'scrollLock', 'leak']

describe('hostile frames never block the shell (A1)', () => {
  for (const state of HOSTILE) {
    it(`Hostile/${state}: sidebar stays hittable and clickable, shell unstyled`, async () => {
      const { page, context } = await wb.open(`?frame=Hostile&state=${state}`)
      try {
        await liveFrame(page)
        await page.waitForTimeout(800)
        assert.equal(await sidebarIsHittable(page, 'AuditLocale'), true, 'sidebar button is the element under the pointer')
        const shell = await page.evaluate(() => ({
          pointerEvents: document.body.style.pointerEvents,
          overflow: document.documentElement.style.overflow,
          dialogs: document.querySelectorAll('dialog[open]').length,
          buttonPadding: getComputedStyle(document.querySelector('aside button')!).paddingTop,
          background: getComputedStyle(document.body).backgroundColor,
          title: document.title,
          dark: document.documentElement.classList.contains('dark'),
          toast: Boolean(document.getElementById('toast-root')),
          storage: Object.keys(localStorage),
        }))
        assert.equal(shell.pointerEvents, '')
        assert.equal(shell.overflow, '')
        assert.equal(shell.dialogs, 0)
        assert.notEqual(shell.buttonPadding, '40px', 'host CSS must not reach the shell')
        assert.notEqual(shell.background, 'rgb(250, 240, 230)', 'host body CSS must not reach the shell')
        assert.equal(shell.title, 'Atelier')
        assert.equal(shell.dark, false)
        assert.equal(shell.toast, false)
        assert.deepEqual(shell.storage, [])
        const started = Date.now()
        await page.locator('aside button', { hasText: /^AuditLocale$/ }).click({ timeout: 2000 })
        await page.waitForFunction(() => new URLSearchParams(location.search).get('frame') === 'AuditLocale', null, { timeout: 2000 })
        assert.ok(Date.now() - started < 2000)
      } finally {
        await context.close()
      }
    })
  }

  it('Tab reaches the sidebar while a frame traps focus', async () => {
    const { page, context } = await wb.open('?frame=Hostile&state=focusTrap')
    try {
      await liveFrame(page)
      await page.waitForTimeout(500)
      await page.locator('aside button').first().focus()
      await page.keyboard.press('Tab')
      const focused = await page.evaluate(() => document.activeElement?.closest('aside') !== null)
      assert.equal(focused, true)
    } finally {
      await context.close()
    }
  })

  it('alert() and window.open are reported, not executed', async () => {
    const { page, context } = await wb.open('?frame=Hostile&state=alert')
    try {
      const { content } = await liveFrame(page)
      await content.getByText('Alerted').waitFor()
      const log = (await frameLog(page)).join('\n')
      assert.match(log, /alert blocked: blocking alert/)
      assert.match(log, /window\.open blocked: https:\/\/example\.com/)
    } finally {
      await context.close()
    }
  })
})

describe('frame controls (A15)', () => {
  it('Close overlays hides a controlled modal; Reset frame reloads it', async () => {
    const { page, context } = await wb.open('?frame=Hostile&state=controlled')
    try {
      const { content } = await liveFrame(page)
      const overlay = content.getByTestId('controlled')
      await overlay.waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await overlay.isVisible(), true, 'a controlled modal ignores Escape')
      await page.getByRole('button', { name: 'Close overlays' }).click()
      await overlay.waitFor({ state: 'hidden' })
      const pointer = await content.locator('body').evaluate((body) => (body as HTMLElement).style.pointerEvents)
      assert.equal(pointer, '')
      await page.getByRole('button', { name: 'Reset frame' }).click()
      await page.frameLocator('iframe[data-atelier-frame-host]').getByTestId('controlled').waitFor()
    } finally {
      await context.close()
    }
  })

  it('Escape leaves the canvas and keeps the selection (A18)', async () => {
    const { page, context } = await wb.open('?mode=canvas&frame=AuditLocale&state=default')
    try {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(200)
      assert.equal(shellParams(page).get('mode'), null, 'plain Escape leaves the canvas')
      assert.equal(shellParams(page).get('frame'), 'AuditLocale', 'and keeps the selection (A18)')
    } finally {
      await context.close()
    }
  })
})

describe('storage isolation (A8)', () => {
  it('a state never sees what another state stored, and the shell is untouched', async () => {
    const { page, context } = await wb.open('?frame=AuditStorage&state=completes')
    try {
      let { content } = await liveFrame(page)
      await content.getByTestId('storage').waitFor()
      await page.getByRole('button', { name: 'FirstVisit', exact: true }).click()
      ;({ content } = await liveFrame(page))
      await page.waitForTimeout(300)
      assert.match(await content.getByTestId('storage').innerText(), /first visit · cookie=none/)
      await page.reload()
      ;({ content } = await liveFrame(page))
      assert.match(await content.getByTestId('storage').innerText(), /first visit/)
      await page.getByRole('button', { name: 'Seeded' }).click()
      await page.waitForTimeout(300)
      ;({ content } = await liveFrame(page))
      await content.getByText(/already onboarded · cookie=session=abc/).waitFor()
      assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [])
    } finally {
      await context.close()
    }
  })
})

describe('keyboard (A16, A17)', () => {
  it('Space on a focused sidebar button selects it in canvas mode', async () => {
    const { page, context } = await wb.open('?mode=canvas&frame=AuditLocale&state=default')
    try {
      await page.locator('aside button', { hasText: /^AuditStorage$/ }).focus()
      await page.keyboard.press('Space')
      await page.waitForFunction(() => new URLSearchParams(location.search).get('frame') === 'AuditStorage', null, { timeout: 2000 })
    } finally {
      await context.close()
    }
  })

  it('canvas cells are buttons that open with Enter, inside a main landmark', async () => {
    const { page, context } = await wb.open('?mode=canvas&frame=AuditLocale&state=default')
    try {
      assert.equal(await page.locator('main').count(), 1)
      const cell = page.getByRole('button', { name: 'AuditStorage · seeded · en' })
      await cell.waitFor({ timeout: 20000 })
      await cell.focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => {
        const params = new URLSearchParams(location.search)
        return params.get('mode') === null && params.get('frame') === 'AuditStorage' && params.get('state') === 'seeded'
      }, null, { timeout: 3000 })
    } finally {
      await context.close()
    }
  })
})
