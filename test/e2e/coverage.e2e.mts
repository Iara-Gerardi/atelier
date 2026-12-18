/**
 * Coverage capture (A19): receipts run the frame in its frame document behind
 * the runtime's guards, see boundary-caught errors and portals, and fail on a
 * problem outcome.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { REPO, startWorkbench, type Workbench } from './harness.mts'
import { captureFrame } from '../../ai/tools/project-graph/capture.ts'
import { scanProject } from '../../ai/tools/project-graph/scan.ts'

const FRAME = `import { useEffect } from 'react'
import { createPortal } from 'react-dom'

export const meta = { name: 'Cov', category: 'Coverage' }

function Child(): never { throw new Error('child boom') }
async function AsyncThing() { await fetch('/backend/async'); return <p>never</p> }
function Portal() { return createPortal(<dialog open>Portal text</dialog>, document.body) }
function Outbound() {
  useEffect(() => { fetch('https://real-backend.example/api').catch(() => {}) }, [])
  return <p>Calls a real backend</p>
}

export default {
  ok: { render: () => <p>Fine</p> },
  child: { render: () => <div><Child /></div> },
  async: { render: () => <AsyncThing /> },
  portal: { render: () => <Portal /> },
  outbound: { render: () => <Outbound /> },
}
`

describe('coverage capture (A19)', () => {
  const root = path.join(REPO, 'test/fixtures', `.tmp-cov-${process.pid}`)
  let wb: Workbench
  before(async () => {
    await rm(root, { recursive: true, force: true })
    await mkdir(path.join(root, 'atelier/frames'), { recursive: true })
    await writeFile(path.join(root, 'package.json'), '{ "name": "cov-fixture", "private": true, "dependencies": { "react": "19" } }\n')
    await writeFile(path.join(root, 'atelier/frames/Cov.frame.tsx'), FRAME)
    process.env.ATELIER_COVERAGE = '1'
    wb = await startWorkbench({ root })
  })
  after(async () => {
    delete process.env.ATELIER_COVERAGE
    await wb?.close()
    await rm(root, { recursive: true, force: true })
  })

  it('fails on boundary-caught errors and async components, sees portals, never reaches a backend', async () => {
    const graph = scanProject(root)
    const url = new URL(wb.url).origin
    const run = (state: string, steps: object[] = []) => captureFrame(wb.browser, url, graph, { frame: 'Cov', state, variants: {}, settleMs: 0, steps } as never)

    const ok = await run('ok', [{ action: 'assert-text', selector: 'p', text: 'Fine' }])
    assert.equal(ok.status, 'asserted', ok.errors.join('\n'))
    assert.equal(ok.outcome?.kind, 'ready')

    const child = await run('child')
    assert.equal(child.status, 'failed')
    assert.equal(child.outcome?.kind, 'render-error')

    const asyncReceipt = await run('async')
    assert.equal(asyncReceipt.status, 'failed')
    assert.ok(['async-component', 'request-storm'].includes(asyncReceipt.outcome!.kind), asyncReceipt.outcome!.kind)

    const portal = await run('portal', [{ action: 'assert-text', selector: 'dialog', text: 'Portal text' }])
    assert.equal(portal.status, 'asserted', portal.errors.join('\n'))

    const outbound = await run('outbound')
    assert.equal(outbound.status, 'failed')
    assert.equal(outbound.outcome?.kind, 'network-blocked')
    assert.deepEqual(wb.backendHits, [])
  })
})
