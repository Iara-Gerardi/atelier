import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { clusterGroups } from '../ai/tools/personalize/group'
import { inventoryForFrame } from '../ai/tools/personalize/inventory'

const args = process.argv.slice(2)
let frame = ''
let write = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--frame') frame = args[++i] ?? ''
  else if (args[i] === '--write') write = true
}

if (!frame) {
  console.error('Usage: npm run atelier:personalize -- --frame HomePage [--write]')
  process.exit(1)
}

const root = process.cwd()
const inventory = inventoryForFrame(root, frame)
const groups = clusterGroups(inventory.nodes).filter((group) => !group.rejected)

console.log(`${inventory.frame}: ${inventory.nodes.length} styled nodes, ${groups.length} groups before measurement`)
for (const group of groups) {
  const via = group.binding.commit === 'existing-prop' ? `prop ${group.binding.component}.${group.binding.prop}` : group.binding.commit
  console.log(`- ${group.label} [${via}] ${group.sources.join(', ')}`)
}

if (write) {
  const dir = path.join(root, '.atelier/personalize')
  mkdirSync(dir, { recursive: true })
  const output = path.join(dir, `${frame}.inventory.json`)
  writeFileSync(output, `${JSON.stringify(inventory, null, 2)}\n`)
  console.log(`wrote ${path.relative(root, output)}`)
}
