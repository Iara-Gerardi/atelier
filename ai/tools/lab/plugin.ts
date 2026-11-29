import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import type { Plugin } from 'vite'
import { inventoryForFrame } from '../personalize/inventory'
import { commitLabChanges, previewLabDiff, revertLabSnapshot } from './commit'
import { dismantleLabs } from './dismantle'
import { inventoryLabForFrame } from './extract'
import { interpretLabSession } from './interpret'
import type { LabControl, LabMeasure, LabValues } from './schema'
import { shouldStampLab, stampLabSource } from './stamp'
import { listLabExperiments, saveLabExperiment } from './store'

function posix(value: string): string {
  return value.split(path.sep).join('/')
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {} as T
  return JSON.parse(raw) as T
}

export function labPlugin(root: string): Plugin {
  return {
    name: 'atelier-lab',
    enforce: 'pre',
    transform(source, id) {
      const file = posix(path.relative(root, id.split('?')[0]))
      if (file.startsWith('../') || !shouldStampLab(file)) return
      try {
        const code = stampLabSource(source, file)
        if (code === source) return
        return { code, map: null }
      } catch (error) {
        this.warn(`[atelier] lab stamp skipped for ${file}: ${String(error)}`)
        return
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const raw = req.url ?? ''
        if (!raw.startsWith('/api/lab') && !raw.startsWith('/api/personalize')) {
          return next()
        }

        res.setHeader('Content-Type', 'application/json')
        const url = new URL(raw, 'http://atelier.local')

        try {
          if (url.pathname === '/api/personalize') {
            const frame = url.searchParams.get('frame') ?? ''
            res.end(JSON.stringify(inventoryForFrame(root, frame)))
            return
          }

          if (url.pathname === '/api/lab/inventory' && req.method === 'GET') {
            const frame = url.searchParams.get('frame') ?? ''
            res.end(JSON.stringify(inventoryLabForFrame(root, frame)))
            return
          }

          if (url.pathname === '/api/lab/interpret' && req.method === 'POST') {
            const body = await readJsonBody<{
              frame: string
              state: string
              variants?: Record<string, string>
              measures?: LabMeasure[]
              skipAi?: boolean
            }>(req)
            const inventory = inventoryLabForFrame(root, body.frame)
            const session = await interpretLabSession({
              rootDir: root,
              inventory,
              measures: body.measures ?? [],
              state: body.state || 'default',
              variants: body.variants ?? {},
              skipAi: body.skipAi,
            })
            res.end(JSON.stringify(session))
            return
          }

          if (url.pathname === '/api/lab/experiments' && req.method === 'GET') {
            const frame = url.searchParams.get('frame') ?? undefined
            res.end(JSON.stringify({ experiments: listLabExperiments(root, frame || undefined) }))
            return
          }

          if (url.pathname === '/api/lab/experiments' && req.method === 'POST') {
            const body = await readJsonBody<{
              id?: string
              name: string
              frame: string
              state: string
              variants?: Record<string, string>
              values: LabValues
              sourceFingerprint: string
            }>(req)
            const saved = saveLabExperiment(root, {
              ...body,
              variants: body.variants ?? {},
              status: 'throwaway',
            })
            res.end(JSON.stringify({ experiment: saved }))
            return
          }

          if (url.pathname === '/api/lab/diff' && req.method === 'POST') {
            const body = await readJsonBody<{
              frame: string
              controls: LabControl[]
              values: LabValues
            }>(req)
            const diff = previewLabDiff(root, body.frame, body.controls ?? [], body.values ?? {})
            res.end(JSON.stringify(diff))
            return
          }

          if (url.pathname === '/api/lab/commit' && req.method === 'POST') {
            const body = await readJsonBody<{
              frame: string
              controls: LabControl[]
              values: LabValues
            }>(req)
            const result = commitLabChanges(root, body.frame, body.controls ?? [], body.values ?? {})
            res.end(JSON.stringify(result))
            return
          }

          if (url.pathname === '/api/lab/revert' && req.method === 'POST') {
            const body = await readJsonBody<{ snapshotId: string }>(req)
            const restoredFiles = revertLabSnapshot(root, body.snapshotId)
            res.end(JSON.stringify({ restoredFiles }))
            return
          }

          if (url.pathname === '/api/lab/dismantle' && req.method === 'POST') {
            const body = await readJsonBody<{
              frame?: string
              experimentId?: string
              all?: boolean
              restoreSnapshotId?: string
            }>(req)
            const result = dismantleLabs(root, body)
            res.end(JSON.stringify(result))
            return
          }

          res.statusCode = 404
          res.end(JSON.stringify({ error: `Unknown lab endpoint: ${url.pathname}` }))
        } catch (error) {
          res.statusCode = 400
          res.end(
            JSON.stringify({
              error: error instanceof Error ? error.message : String(error),
            }),
          )
        }
      })
    },
  }
}
