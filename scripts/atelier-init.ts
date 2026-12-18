import { parseArgs } from 'node:util'
import path from 'node:path'
import { atelierDir } from '../ai/tools/layout'
import { runAtelierInit } from '../ai/tools/project-init/run'

async function main() {
  const { values } = parseArgs({ options: {
    decisions: { type: 'string' }, root: { type: 'string' }, model: { type: 'string' },
    static: { type: 'boolean' }, ai: { type: 'boolean' }, refresh: { type: 'boolean' },
    json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) {
    console.log('Usage: atelier init [--root <directory>] [--ai | --model <id> | --static] [--decisions jev|off] [--refresh] [--json]')
    console.log('Write the project graph and discover scenes, global variants and frame states.')
    return
  }
  if (values.static && (values.model !== undefined || values.ai)) throw new Error('Choose --static or --ai/--model.')
  if (values.model !== undefined && !values.model.trim()) throw new Error('--model requires a model ID.')
  const discovery = await runAtelierInit({
    decisions: values.decisions, rootDir: values.root, model: values.model, staticOnly: values.static, ai: values.ai, refresh: values.refresh,
    progress: message => console.error(`[atelier init] ${message}`),
  })
  for (const [name, workflow] of Object.entries({ scenes: discovery.scenes, variants: discovery.variants, states: discovery.states })) {
    if (workflow.reason) console.error(`[atelier init] ${name}: ${workflow.reason} Local evidence was retained.`)
  }
  if (values.json) {
    console.log(JSON.stringify(discovery, null, 2))
    return
  }
  const axes = discovery.variants.candidates
  console.log(`Found ${discovery.scenes.definitions.length} flows (${discovery.scenes.globalNav} shared-navigation links kept as edges), ${Object.keys(discovery.variants.declared).length} declared and ${discovery.variants.definitions.length} promoted global axes, and ${discovery.states.definitions.length} frames or frame candidates.`)
  for (const axis of axes) console.log(`  axis ${axis.key} [${axis.values.join(', ')}] ${axis.status}${axis.reason ? ` (${axis.reason})` : ''}${axis.adapters.length ? ` via ${axis.adapters.join(', ')}` : ''}`)
  const directory = atelierDir(values.root ?? process.cwd())
  console.log('Previews and discovery written under ' + directory)
  const skipped = discovery.previews?.skipped ?? []
  const reasons = new Map<string, string[]>()
  for (const item of skipped) reasons.set(item.reason, [...(reasons.get(item.reason) ?? []), item.id])
  for (const [reason, ids] of [...reasons].sort()) console.warn(`Skipped (${reason}, ${ids.length}): ${ids.join(', ')}`)
  if (discovery.previews?.nonVisual.length) console.log(`Providers and controllers kept out of the visual catalog: ${discovery.previews.nonVisual.map(item => item.file + '#' + item.export).join(', ')}`)
}

main().catch(error => {
  console.error(`[atelier init] ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
