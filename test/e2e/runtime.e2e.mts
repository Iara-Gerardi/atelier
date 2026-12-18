/**
 * A2, A3, A4, A5, A9: throwing renders, navigation, network and outcome
 * classification inside frame documents.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { frameLog, liveFrame, settledOutcome, shellParams, startWorkbench, waitForOutcome, type Workbench } from './harness.mts'

let wb: Workbench
before(async () => { wb = await startWorkbench() })
after(async () => { await wb?.close() })

describe('throwing render() (A2)', () => {
  for (const state of ['inrender', 'child']) {
    it(`AuditThrow/${state} opened by URL shows the error card and keeps the shell`, async () => {
      const { page, context } = await wb.open(`?frame=AuditThrow&state=${state}`)
      try {
        const { content } = await liveFrame(page)
        await content.getByText(`AuditThrow @ ${state} failed to render`).waitFor()
        assert.equal(await settledOutcome(page), 'render-error')
        assert.equal(await page.locator('aside').count(), 1)
        await page.locator('aside button', { hasText: /^AuditLocale$/ }).click()
        const next = await liveFrame(page)
        await next.content.getByTestId('greeting').waitFor()
      } finally {
        await context.close()
      }
    })
  }
})

describe('navigation never leaves the workbench (A3)', () => {
  const attempts: [string, string, RegExp][] = [
    ['link', 'link', /link → \/en\/login/],
    ['plain', 'anchor', /anchor → \/en\/help/],
    ['submit', 'form', /form → \/en\/verify\/abc\?q=hi/],
    ['assign', 'location', /location → \/x/],
    ['router', 'router', /router → \/en\/router-target/],
  ]
  for (const [testId, via, expected] of attempts) {
    it(`${via} navigation is reported and blocked`, async () => {
      const { page, context } = await wb.open('?frame=AuditNav&state=default')
      try {
        const before = page.url()
        const { content } = await liveFrame(page)
        await content.getByTestId(testId).click()
        await waitForOutcome(page, 'navigation-blocked')
        assert.equal(page.url(), before)
        assert.equal(await page.locator('aside').count(), 1)
        const log = (await frameLog(page)).join('\n')
        assert.match(log, expected)
        // The frame document is still the same one.
        assert.match(await content.getByTestId('info').innerText(), /path=\/en\/verify\/abc/)
      } finally {
        await context.close()
      }
    })
  }
})

describe('route context (A9)', () => {
  it('next/navigation reports the frame route, not the workbench URL', async () => {
    const { page, context } = await wb.open('?frame=AuditNav&state=default&v=locale:es')
    try {
      const { content } = await liveFrame(page)
      const info = content.getByTestId('info')
      assert.equal(await info.innerText(), 'path=/es/verify/abc tab=null state=null locale=es token=abc')
      await content.getByTestId('tab').click()
      await content.getByText(/tab=photos/).waitFor()
      assert.equal(shellParams(page).get('tab'), null, 'the shell URL is untouched')
      assert.equal(await settledOutcome(page), 'ready')
    } finally {
      await context.close()
    }
  })
})

describe('network (A4)', () => {
  const cases: [string, RegExp, string][] = [
    ['mocked', /^Loaded 1$/, 'ready'],
    ['frameMock', /^Loaded 7$/, 'ready'],
    ['project', /^Loaded true$/, 'ready'],
    ['xhr', /^XHR 200 \{"n":3\}$/, 'ready'],
    ['post', /^Failed: Failed to fetch$/, 'network-blocked'],
  ]
  for (const [state, text, kind] of cases) {
    it(`AuditNetwork/${state}`, async () => {
      const hits = wb.backendHits.length
      const { page, context } = await wb.open(`?frame=AuditNetwork&state=${state}`)
      try {
        const { content } = await liveFrame(page)
        await content.getByText(text).waitFor()
        assert.equal(await settledOutcome(page), kind)
        assert.equal(wb.backendHits.length, hits, 'no request reached the backend')
      } finally {
        await context.close()
      }
    })
  }

  it('a pending mock keeps the frame waiting', async () => {
    const { page, context } = await wb.open('?frame=AuditNetwork&state=pending')
    try {
      const { content } = await liveFrame(page)
      await content.getByText('Loading').waitFor()
      await waitForOutcome(page, 'waiting')
    } finally {
      await context.close()
    }
  })

  it('an async component storm is stopped and classified', async () => {
    const hits = wb.backendHits.length
    const { page, context } = await wb.open('?frame=AuditAsync&state=default')
    try {
      await liveFrame(page)
      await waitForOutcome(page, 'async-component')
      await page.waitForTimeout(3000)
      const log = await frameLog(page)
      const requests = log.filter((line) => line.includes('/backend/audit-data'))
      assert.ok(requests.length <= 25, `at most ~21 requests, saw ${requests.length}`)
      assert.ok(log.some((line) => /STORM/.test(line)), 'the storm guard fired')
      assert.equal(wb.backendHits.length, hits)
      await page.locator('aside button', { hasText: /^AuditLocale$/ }).click()
      await (await liveFrame(page)).content.getByTestId('greeting').waitFor()
    } finally {
      await context.close()
    }
  })
})

describe('outcome classification (A5)', () => {
  const kinds: [string, string][] = [
    ['ready', 'ready'],
    ['empty', 'empty'],
    ['renderError', 'render-error'],
    ['appError', 'app-error'],
    ['brokenMedia', 'broken-media'],
    ['redirect', 'redirect'],
    ['serverOnly', 'server-only'],
  ]
  for (const [state, kind] of kinds) {
    it(`AuditOutcome/${state} → ${kind}`, async () => {
      const { page, context } = await wb.open(`?frame=AuditOutcome&state=${state}`)
      try {
        await liveFrame(page)
        assert.equal(await settledOutcome(page), kind)
        const badge = await page.locator('[data-atelier-outcome-badge]').getAttribute('data-atelier-outcome-badge')
        assert.equal(badge, kind)
      } finally {
        await context.close()
      }
    })
  }
})
