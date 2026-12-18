/**
 * A22: with frames served from another site (VITE_ATELIER_FRAME_ORIGIN) a
 * CPU hang runs in the frame's own process: the shell stays responsive and
 * the heartbeat watchdog reports the frame as unresponsive, then recovers.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { liveFrame, startWorkbench, waitForOutcome, type Workbench } from './harness.mts'

let wb: Workbench
before(async () => { wb = await startWorkbench({ crossOriginFrames: true }) })
after(async () => { await wb?.close() })

describe('process-isolated frames (A22)', () => {
  it('a hung frame is reported unresponsive while the shell keeps working', async () => {
    const { page, context } = await wb.open('?frame=AuditHang&state=default')
    try {
      const { host, content } = await liveFrame(page)
      assert.match((await host.getAttribute('src'))!, /^http:\/\/127\.0\.0\.1:/)
      await content.getByTestId('hang').waitFor()
      await waitForOutcome(page, 'ready')
      await content.getByTestId('hang').click({ noWaitAfter: true, timeout: 2000 }).catch(() => {})
      await waitForOutcome(page, 'unresponsive', 5500)
      // The shell answers while the frame is busy.
      const started = Date.now()
      assert.equal(await page.evaluate(() => document.querySelectorAll('aside button').length > 0), true)
      assert.ok(Date.now() - started < 1000)
      await waitForOutcome(page, 'ready', 10000)
    } finally {
      await context.close()
    }
  })
})
