/**
 * Per-frame data versions for the overview cache (A12). On every file change
 * the dev server walks the module graph upwards from the changed module and
 * tells the workbench which frame modules depend on it
 * (`atelier:frames-changed`). Only those frames' thumbnails are captured
 * again; a change reaching the workbench runtime itself (providers, network
 * mocks, the global stylesheet, variants) invalidates every frame.
 */
import path from 'node:path'
import { normalizePath, type Plugin } from 'vite'

export const FRAMES_CHANGED_EVENT = 'atelier:frames-changed'

export interface FramesChanged {
  /** Frame module keys, as the workbench's frame loaders name them. */
  frames: string[]
  /** Every frame is affected. */
  all: boolean
}

export interface GraphNode {
  file: string | null
  importers: Iterable<GraphNode>
}

/**
 * Key Vite gives a module in an aliased `import.meta.glob`: the path relative
 * to the Vite root, with a leading `/` inside the root.
 */
export function frameModuleKey(root: string, file: string): string {
  const relative = path.posix.relative(normalizePath(root), normalizePath(file))
  return relative.startsWith('..') ? relative : '/' + relative
}

export function affectedFrames(
  changed: Iterable<GraphNode>,
  options: { isFrame: (file: string) => boolean; isWorkbench: (file: string) => boolean; key: (file: string) => string },
): FramesChanged {
  const frames = new Set<string>()
  const seen = new Set<GraphNode>()
  const queue = [...changed]
  let all = false
  while (queue.length) {
    const node = queue.shift()!
    if (seen.has(node)) continue
    seen.add(node)
    const file = node.file ? normalizePath(node.file) : null
    if (file && options.isFrame(file)) {
      frames.add(options.key(file))
      // Frames are imported by the workbench loaders; going further would invalidate everything.
      continue
    }
    if (file && options.isWorkbench(file)) {
      all = true
      continue
    }
    for (const importer of node.importers) queue.push(importer)
  }
  return { frames: [...frames].sort(), all }
}

export function frameVersionsPlugin(root: string, workbenchDir: string): Plugin {
  const workbench = normalizePath(workbenchDir) + '/'
  return {
    name: 'atelier-frame-versions',
    apply: 'serve',
    hotUpdate(options) {
      if (this.environment.name !== 'client' || !options.modules.length) return
      // Only the edited file's own modules: CSS that a Tailwind-style plugin regenerates for a
      // component edit must not invalidate every frame.
      const own = options.modules.filter((node) => !node.file || normalizePath(node.file) === normalizePath(options.file))
      const changed = affectedFrames(own, {
        isFrame: (file) => file.endsWith('.frame.tsx'),
        isWorkbench: (file) => file.startsWith(workbench) && !file.includes('/frames/') && !file.includes('/mocks/'),
        key: (file) => frameModuleKey(root, file),
      })
      if (changed.all || changed.frames.length) {
        this.environment.hot.send({ type: 'custom', event: FRAMES_CHANGED_EVENT, data: changed })
      }
    },
  }
}
