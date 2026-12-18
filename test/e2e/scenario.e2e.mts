/**
 * State scenarios (I1): network mocks installed before mount, steps, checks,
 * and the result reported through the shared outcome classification — for a
 * hand-written frame and for frames `atelier init` generates.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cp, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { REPO, liveFrame, settledOutcome, startWorkbench, type Workbench } from './harness.mts'

async function outcomeOf(wb: Workbench, frame: string, state: string) {
  const { page, context } = await wb.open(`?frame=${encodeURIComponent(frame)}&state=${encodeURIComponent(state)}`)
  try {
    const kind = await settledOutcome(page, 20000)
    const { frame: document } = await liveFrame(page)
    const diagnosis = await document.evaluate(() => (window as unknown as { __atelier: { diagnosis(): { detail: string; evidence: string[] } } }).__atelier.diagnosis())
    return { kind, ...diagnosis, text: await document.locator('body').innerText() }
  } finally {
    await context.close()
  }
}

describe('scenario runtime (I1)', () => {
  let wb: Workbench
  before(async () => { wb = await startWorkbench() })
  after(async () => { await wb?.close() })

  it('runs steps and checks; an expected alert is the intended state; failures are scenario-failed', async () => {
    const loading = await outcomeOf(wb, 'AuditScenario', 'loading')
    assert.equal(loading.kind, 'waiting', 'a pending mock is an intentional, settled wait')
    assert.ok(loading.evidence.includes('scenario passed: text "Loading…"'), loading.evidence.join('\n'))

    const error = await outcomeOf(wb, 'AuditScenario', 'error')
    assert.equal(error.kind, 'ready', error.evidence.join('\n'))
    assert.ok(error.evidence.includes('scenario passed: role alert'))

    const selected = await outcomeOf(wb, 'AuditScenario', 'selected')
    assert.equal(selected.kind, 'ready', selected.evidence.join('\n'))
    assert.ok(selected.evidence.includes('scenario passed: step 1: click button "General"'))
    assert.ok(selected.evidence.includes('scenario passed: enabled button "Create canvas"'))

    const wrong = await outcomeOf(wb, 'AuditScenario', 'wrongText')
    assert.equal(wrong.kind, 'scenario-failed')
    assert.equal(wrong.detail, 'text "No channels": not shown')

    const missing = await outcomeOf(wb, 'AuditScenario', 'missingStep')
    assert.equal(missing.kind, 'scenario-failed')
    assert.match(missing.detail, /step 1: click button "Archive": target not found/)
    assert.deepEqual(wb.backendHits, [])
  })
})

describe('generated frames run their scenarios (I1)', () => {
  const root = path.join(REPO, 'test/fixtures', `.tmp-init-${process.pid}`)
  let wb: Workbench
  before(async () => {
    await rm(root, { recursive: true, force: true })
    await cp(path.join(REPO, 'test/fixtures/projects/discovery-app'), root, { recursive: true })
    await symlink(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), 'dir')
    const { runAtelierInit } = await import('../../ai/tools/project-init/run.ts')
    await runAtelierInit({ rootDir: root, staticOnly: true })
    wb = await startWorkbench({ root })
  })
  after(async () => {
    await wb?.close()
    await rm(root, { recursive: true, force: true })
  })

  it('ChannelImportDialog: every generated state passes its checks with the generated network mocks', async () => {
    const expected: Record<string, string> = { loading: 'waiting', error: 'ready', empty: 'ready', ready: 'ready', selected: 'ready' }
    for (const [state, kind] of Object.entries(expected)) {
      const result = await outcomeOf(wb, 'ChannelImportDialog', state)
      assert.equal(result.kind, kind, `${state}: ${result.detail}\n${result.evidence.join('\n')}`)
      assert.ok(result.evidence.some((line) => line.startsWith('scenario passed')), `${state} ran its scenario`)
      assert.ok(!result.evidence.some((line) => line.startsWith('scenario failed')), `${state}: ${result.evidence.join('\n')}`)
    }
  })
})
