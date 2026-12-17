import path from 'node:path'
import { existsSync } from 'node:fs'

export function sourceDir(root: string) {
  for (const name of ['app', 'components', 'pages']) {
    if (existsSync(path.join(root, name))) return ''
    if (existsSync(path.join(root, 'src', name))) return 'src'
  }
  return ''
}

export function atelierDir(root: string) {
  return path.resolve(root, sourceDir(root), 'atelier')
}

export function readPath(root: string, file: string) {
  const current = path.join(atelierDir(root), file)
  const legacy = path.resolve(root, '.atelier', file)
  return !existsSync(current) && existsSync(legacy) ? legacy : current
}
