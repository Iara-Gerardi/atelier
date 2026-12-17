import { parseArgs } from 'node:util'
import { initOutput, runAtelierInit } from '../ai/tools/project-init/run'

async function main() {
  const { values } = parseArgs({ options: {
    root: { type: 'string' }, model: { type: 'string' },
    static: { type: 'boolean' }, refresh: { type: 'boolean' },
    json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) {
    console.log('Usage: atelier init [--root <directory>] [--model <id> | --static] [--refresh] [--json]')
    console.log('Write the project graph and discover scenes, global variants and frame states.')
    return
  }
  if (values.static && values.model !== undefined) throw new Error('Choose --static or --model.')
  if (values.model !== undefined && !values.model.trim()) throw new Error('--model requires a model ID.')
  const discovery = await runAtelierInit({
    rootDir: values.root, model: values.model, staticOnly: values.static, refresh: values.refresh,
    progress: message => console.error(`[atelier init] ${message}`),
  })
  for (const [name, workflow] of Object.entries({ scenes: discovery.scenes, variants: discovery.variants, states: discovery.states })) {
    if (workflow.reason) console.error(`[atelier init] ${name}: ${workflow.reason} Local evidence was retained.`)
  }
  if (values.json) {
    console.log(JSON.stringify(discovery, null, 2))
    return
  }
  console.log(`Found ${discovery.scenes.definitions.length} flows, ${Object.keys(discovery.variants.declared).length} declared and ${discovery.variants.definitions.length} proposed global variants, and ${discovery.states.definitions.length} frames or frame candidates.`)
  console.log(`Discovery: ${initOutput}`)
}

main().catch(error => {
  console.error(`[atelier init] ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
