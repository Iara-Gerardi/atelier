import { parseArgs } from 'node:util'
import { dismantleLabs } from '../ai/tools/lab/dismantle'
import { inventoryLabForFrame } from '../ai/tools/lab/extract'
import { interpretLabSession } from '../ai/tools/lab/interpret'
import { listLabExperiments } from '../ai/tools/lab/store'

async function main() {
  const { values } = parseArgs({
    options: {
      frame: { type: 'string' },
      state: { type: 'string', default: 'default' },
      'no-ai': { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
      dismantle: { type: 'boolean', default: false },
      all: { type: 'boolean', default: false },
      id: { type: 'string' },
      'restore-snapshot': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  })

  const root = process.cwd()

  if (values.dismantle) {
    if (!values.frame && !values.all && !values['restore-snapshot']) {
      console.error('Pass --frame <Frame>, --all, or --restore-snapshot <id> with --dismantle.')
      process.exit(1)
    }
    const result = dismantleLabs(root, {
      frame: values.frame,
      experimentId: values.id,
      all: values.all,
      restoreSnapshotId: values['restore-snapshot'],
    })
    if (values.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log(
        `Dismantled ${result.removedExperiments} experiment(s), removed ${result.removedFiles.length} file(s), restored ${result.restoredFiles.length} file(s), cleared ${result.clearedCacheFiles} cache file(s).`,
      )
    }
    return
  }

  if (values.list) {
    const experiments = listLabExperiments(root, values.frame)
    if (values.json) {
      console.log(JSON.stringify(experiments, null, 2))
      return
    }
    if (experiments.length === 0) {
      console.log('No stored throwaway labs.')
      return
    }
    for (const exp of experiments) {
      console.log(
        `- [${exp.status}] ${exp.id} · ${exp.frame}@${exp.state} "${exp.name}" (${Object.keys(exp.values).length} override(s))`,
      )
    }
    return
  }

  if (!values.frame) {
    console.error(
      'Usage: npm run atelier:lab -- --frame <Frame> [--state <state>] [--no-ai] [--list] [--dismantle] [--all]',
    )
    process.exit(1)
  }

  const inventory = inventoryLabForFrame(root, values.frame)
  const syntheticMeasures = inventory.nodes.map((node) => ({
    nodeId: node.id,
    instances: node.repeat.kind === 'map' ? 4 : 1,
    areaRatio: node.kind === 'style' ? 0.25 : 0.15,
    visible: true,
    computed: {},
  }))

  const session = await interpretLabSession({
    rootDir: root,
    inventory,
    measures: syntheticMeasures,
    state: values.state,
    variants: {},
    skipAi: values['no-ai'],
  })

  if (values.json) {
    console.log(JSON.stringify(session, null, 2))
    return
  }

  console.log(
    `${session.frame}@${session.state}: ${session.controls.length} mind-reader controls (${session.interpreter}${session.cached ? ', cached' : ''})`,
  )
  for (const control of session.controls) {
    console.log(
      `- [${control.kind}] ${control.label} (default: ${JSON.stringify(control.default)}) — ${control.why} [${control.sources[0]}]`,
    )
  }
  if (session.presets.length > 0) {
    console.log('Presets:')
    for (const preset of session.presets) {
      console.log(`  * ${preset.name}: ${preset.description}`)
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
