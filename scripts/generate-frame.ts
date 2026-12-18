import { parseArgs } from 'node:util'
import { runGenerateFrame } from '../ai/tools/generate-frame'

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      src: { type: 'string' }, output: { type: 'string' }, preview: { type: 'boolean' },
      force: { type: 'boolean' }, ai: { type: 'boolean' }, root: { type: 'string' },
    },
  })
  const src = values.src ?? positionals[0]
  if (!src) {
    console.error('Usage: npx atelier gen-frame --src <file> [--preview] [--output <path>] [--force] [--ai]')
    process.exitCode = 2
    return
  }
  const result = await runGenerateFrame({ componentPath: src, mode: values.preview ? 'preview' : 'write', outputPath: values.output, force: values.force, ai: values.ai })
  for (const item of result.skipped) console.warn(`Skipped ${item.id} (${item.reason}): ${item.detail}`)
  if (result.mode === 'preview') {
    for (const file of result.files) console.log(`// ${file.path}\n${file.text}`)
    return
  }
  for (const file of result.files) console.log(`Wrote ${file.path}`)
}

main().catch((error) => {
  console.error(`gen-frame failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
