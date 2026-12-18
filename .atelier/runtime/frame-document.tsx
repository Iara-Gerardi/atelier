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
import type { BootedDocument } from './entry'

const FRAME_STYLE = `@layer atelier-frame {
  html, body { margin: 0; }
  #root[data-atelier-layout='centered'] {
    box-sizing: border-box; min-height: 100vh; padding: 40px;
    display: flex; align-items: center; justify-content: center;
  }
}`

export async function renderFrameDocument(boot: BootedDocument): Promise<void> {
  const { request, collector, network } = boot
  const container = document.getElementById('root')!
  const style = document.createElement('style')
  style.textContent = FRAME_STYLE
  document.head.prepend(style)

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
  })
}
