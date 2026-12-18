import { main } from './cli/main'

main().catch(error => {
  console.error(`atelier: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
