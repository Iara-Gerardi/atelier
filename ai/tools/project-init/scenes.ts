import type { Screen, Transition } from './evidence'
import type { SkipRecord } from './scenarios'

/**
 * Writes discovered flows as scenes. Each step is a frame (a declared one for
 * the page, else the generated one); a flow is split where a step has no frame
 * or repeats the previous frame, and every dropped transition is reported.
 * Outcomes carry what the app actually navigates to (`href`, the raw literal),
 * how the user triggers it, and the locale the link sets.
 */

export interface Flow {
  name: string
  goal: string | null
  origin: 'static' | 'model'
  steps: Screen[]
  transitions: Transition[]
}

export interface SceneRecord {
  name: string
  origin: 'static' | 'model'
  steps: { route: string; frame: string; state: string }[]
  transitions: { from: string; to: string; raw: string; href: string; trigger: string; evidence: string; locale?: string; via?: string[] }[]
}

export function planScenes(flows: Flow[], options: {
  existing: Set<string>
  frameFor: (screen: Screen) => { frame: string; state: string } | undefined
  /** Axes that outcomes may set (`set: { locale }`). */
  axes: Set<string>
}): { files: Map<string, string>; records: Record<string, SceneRecord>; skipped: SkipRecord[] } {
  const files = new Map<string, string>()
  const records: Record<string, SceneRecord> = {}
  const skipped: SkipRecord[] = []
  const names = new Set(options.existing)
  const fileNames = new Set<string>()
  for (const flow of flows) {
    const steps = flow.steps.map(screen => options.frameFor(screen))
    // Keep transitions whose two steps have different frames; flows split at the others.
    const runs: number[][] = []
    let run: number[] = [0]
    for (let i = 1; i < steps.length; i++) {
      const missing = [i - 1, i].find(index => !steps[index])
      const repeated = missing === undefined && steps[i - 1]!.frame === steps[i]!.frame
      if (missing !== undefined || repeated) {
        skipped.push(missing !== undefined
          ? transitionSkip(flow, i, 'missing-step-frame', `${flow.steps[missing].route} has no frame.`)
          : transitionSkip(flow, i, 'same-frame-consecutive', `${flow.steps[i].route} renders the same frame as the previous step.`))
        runs.push(run)
        run = [i]
      } else run.push(i)
    }
    runs.push(run)
    const whole = runs.length === 1
    for (const indices of runs) {
      if (indices.length < 2) continue
      const name = whole ? flow.name : indices.map(i => flow.steps[i].route).join(' → ')
      if (names.has(name)) {
        skipped.push({ kind: 'scene', id: name, reason: 'scene-exists', detail: 'A scene with this name already exists.' })
        continue
      }
      names.add(name)
      const record: SceneRecord = { name, origin: flow.origin, steps: [], transitions: [] }
      const nodes: Record<string, unknown> = {}
      indices.forEach((stepIndex, position) => {
        const step = steps[stepIndex]!
        record.steps.push({ route: flow.steps[stepIndex].route, ...step })
        const nextIndex = indices[position + 1]
        const outcomes = []
        if (nextIndex !== undefined) {
          const transition = flow.transitions[stepIndex]
          const next = steps[nextIndex]!
          const set = transition.locale && options.axes.has('locale') ? { set: { locale: transition.locale } } : {}
          outcomes.push({
            ...next, href: transition.href, id: 'step' + (position + 1), to: 'step' + (position + 1), trigger: transition.trigger,
            description: flow.goal ?? `${transition.trigger} (${transition.file}:${transition.line}) navigates to ${transition.raw}${transition.via?.length ? ` through ${transition.via.join(', ')}` : ''}.`,
            default: true, ...set,
          })
          record.transitions.push({
            from: transition.from, to: transition.to, raw: transition.raw, href: transition.href, trigger: transition.trigger,
            evidence: `${transition.file}:${transition.line}`, ...(transition.locale ? { locale: transition.locale } : {}), ...(transition.via ? { via: transition.via } : {}),
          })
        }
        nodes['step' + position] = { ...step, outcomes }
      })
      let stem = sceneFileStem(name)
      for (let n = 2; fileNames.has(stem); n++) stem = sceneFileStem(name) + '-' + n
      fileNames.add(stem)
      const file = 'scenes/auto/' + stem + '.scene.tsx'
      files.set(file, 'export const meta = ' + JSON.stringify({ name, category: 'Auto' }) + '\nexport default '
        + JSON.stringify({ initial: 'step0', nodes }, null, 2) + '\n')
      records[file] = record
    }
  }
  return { files, records, skipped }
}

/**
 * A readable file name for a scene: `/ → /login → /canvas` becomes
 * `home-login-canvas`, a model-named flow `Sign up` becomes `sign-up`.
 */
export function sceneFileStem(name: string): string {
  const parts = name.split('→').map(part => part.trim()).map(part => part === '/' ? 'home' : part)
  const stem = parts.join('-').toLowerCase().replace(/\[+\.*|\]+/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return stem || 'scene'
}

function transitionSkip(flow: Flow, index: number, reason: SkipRecord['reason'], detail: string): SkipRecord {
  const transition = flow.transitions[index - 1]
  return {
    kind: 'scene', id: `${flow.steps[index - 1].route} → ${flow.steps[index].route}`, file: flow.steps[index - 1].file, reason, detail,
    ...(transition ? { evidence: [`${transition.file}:${transition.line}`] } : {}),
  }
}
