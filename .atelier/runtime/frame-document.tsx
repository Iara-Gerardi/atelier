/**
 * Renders one frame state in its own document (A1). Loaded by `entry.ts`
 * after the guards are installed.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { SceneActionContextValue } from '../SceneActionContext'
import { postToHost } from './bridge'
import { redirectTarget } from './errors'
import { FrameRoot, ModuleError } from './FrameRoot'
import { loadFrame, loadProjectNetwork, loadProviders, onModulesChanged, type ProvidersModule } from './modules'
import { DEFAULT_POLICY } from './network'
import { frameNavigate } from './navigation'
import { serializeError, type ErrorSource } from './protocol'
import { normalizeScenario, ScenarioRun } from './scenario'
import { nativeTimers } from './timers'
import { forceEagerLoading, stableLayout, takeSnapshot } from './snapshot'
import type { BootedDocument } from './entry'
import { collectDomSignals, type Diagnosis } from './diagnose'

const FRAME_STYLE = `@layer atelier-frame {
  html, body { margin: 0; }
  #root[data-atelier-layout='centered'] {
    box-sizing: border-box; min-height: 100vh; padding: 40px;
    display: flex; align-items: center; justify-content: center;
  }
  /* Overview capture: the content at its natural size, measured from the top-left corner. */
  #root[data-atelier-capture][data-atelier-layout='centered'] {
    display: block; width: fit-content; max-width: 100%; min-height: 0; padding: 0;
  }
}`

/**
 * Capture mode (A6): wait for the shared settle signal (the same one the live
 * frame shows), bounded by the budget; let layout stop moving; snapshot; post
 * the snapshot with the diagnosis. A result that is not settled is not final:
 * the overview shows it as waiting and retries.
 */
async function capture(boot: BootedDocument, budgetMs: number, started: number): Promise<void> {
  const { collector } = boot
  await new Promise<void>((resolve) => {
    const deadline = nativeTimers.setTimeout(done, Math.max(0, budgetMs - (performance.now() - started)))
    const off = collector.onDiagnosis((diagnosis: Diagnosis) => { if (diagnosis.settled) done() })
    const poll = nativeTimers.setInterval(() => { if (collector.diagnosis().settled) done() }, 100)
    function done() {
      nativeTimers.clearTimeout(deadline)
      nativeTimers.clearInterval(poll)
      off()
      resolve()
    }
  })
  await stableLayout(document)
  const diagnosis = collector.diagnosis()
  let snapshot
  try {
    snapshot = takeSnapshot(document)
  } catch (error) {
    snapshot = { html: '', width: 1, height: 1, sheets: [] }
    collector.record('module', serializeError(error))
  }
  postToHost({ type: 'snapshot', snapshot, diagnosis, elapsedMs: Math.round(performance.now() - started) })
}

export async function renderFrameDocument(boot: BootedDocument): Promise<void> {
  const { request, collector, network } = boot
  const container = document.getElementById('root')!
  const started = performance.now()
  const style = document.createElement('style')
  style.setAttribute('data-atelier-frame-style', '')
  style.textContent = FRAME_STYLE
  document.head.prepend(style)
  const capturing = request?.capture
  if (capturing) {
    container.setAttribute('data-atelier-capture', '')
    forceEagerLoading(document)
  }

  const record = (source: ErrorSource) => (error: unknown) => {
    const serialized = serializeError(error)
    const href = redirectTarget(serialized)
    if (href !== null) {
      collector.navigation(href)
      postToHost({ type: 'navigate', href, via: 'redirect' })
    }
    collector.record(source, serialized)
  }
  const root = createRoot(container, {
    onCaughtError: record('render'),
    onUncaughtError: record('uncaught'),
    onRecoverableError: (error) => postToHost({ type: 'error', source: 'recoverable', error: serializeError(error) }),
  })
  const fail = (title: string, error: unknown) => {
    collector.record('module', serializeError(error))
    root.render(<ModuleError title={title} message={serializeError(error).message} />)
    collector.started()
    if (capturing) requestAnimationFrame(() => void capture(boot, 0, started))
  }
  if (!request) return fail('Invalid frame request', new Error('The frame document URL has no valid ?atelier-frame= request.'))

  // Reload this document (fresh realm) when the frame module or anything it imports changes.
  onModulesChanged(() => postToHost({ type: 'reset-request', reason: 'A frame module changed.' }))

  let providers: ProvidersModule = {}
  try {
    const [projectNetwork, loadedProviders] = await Promise.all([loadProjectNetwork(), loadProviders()])
    providers = loadedProviders
    network.gate.policy = { ...DEFAULT_POLICY, ...projectNetwork.policy }
    network.gate.levels = { project: projectNetwork.default }
    await import('atelier:styles')
  } catch (error) {
    return fail('Project setup failed to load (atelier/network.ts, atelier/providers.tsx or the global stylesheet)', error)
  }

  let module
  try {
    module = await loadFrame(request.file)
  } catch (error) {
    return fail(`${request.frame} failed to load`, error)
  }
  const state = module.default[request.state]
  if (!state) return fail(`${request.frame} has no state "${request.state}"`, new Error(`Available: ${Object.keys(module.default).join(', ')}`))
  network.gate.levels = { state: state.network, frame: module.meta.network, project: network.gate.levels.project }

  container.dataset.atelierLayout = module.meta.layout ?? 'centered'
  collector.ready = state.ready
  const scenario = normalizeScenario(state.scenario)
  const run = scenario && new ScenarioRun(scenario, document, () => ({
    renderError: collector.errors.some((entry) => ['render', 'uncaught', 'module'].includes(entry.source)),
    visible: Boolean(document.body && collectDomSignals(document).visible),
  }))
  collector.scenario = run
  const scene: SceneActionContextValue | undefined = request.scene && {
    outcomes: request.scene.outcomes,
    dispatch: (outcomeId) => postToHost({ type: 'dispatch', outcomeId }),
    dispatchByHref: (href) => frameNavigate(href, 'router') === 'reported',
  }
  root.render(
    <StrictMode>
      <FrameRoot
        frame={request.frame}
        stateKey={request.state}
        state={state}
        variants={request.variants}
        Providers={providers.default}
        scene={scene}
      />
    </StrictMode>,
  )
  requestAnimationFrame(() => {
    collector.started()
    postToHost({ type: 'rendered' })
    if (run) void run.run(() => collector.waitQuiet(), () => collector.schedule())
    if (capturing) void capture(boot, capturing.budgetMs, started)
  })
}
