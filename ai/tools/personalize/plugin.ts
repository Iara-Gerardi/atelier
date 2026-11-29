import path from 'node:path'
import type { Plugin } from 'vite'
import { inventoryForFrame } from './inventory'
import { shouldStamp, stampPersonalizeSource } from './stamp'

function posix(value: string): string {
  return value.split(path.sep).join('/')
}

export function personalizePlugin(root: string): Plugin {
  return {
    name: 'atelier-personalize',
    enforce: 'pre',
    transform(source, id) {
      const file = posix(path.relative(root, id.split('?')[0]))
      if (file.startsWith('../') || !shouldStamp(file)) return
      try {
        const code = stampPersonalizeSource(source, file)
        if (code === source) return
        return { code, map: null }
      } catch (error) {
        this.warn(`[atelier] personalize stamp skipped for ${file}: ${String(error)}`)
        return
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const raw = req.url ?? ''
        if (!raw.startsWith('/api/personalize')) return next()
        res.setHeader('Content-Type', 'application/json')
        try {
          const frame = new URL(raw, 'http://atelier.local').searchParams.get('frame') ?? ''
          res.end(JSON.stringify(inventoryForFrame(root, frame)))
        } catch (error) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
        }
      })
    },
  }
}
