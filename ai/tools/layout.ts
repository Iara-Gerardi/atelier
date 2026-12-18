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

/** Absolute path of a project file inside the Atelier folder (`atelier/` or `src/atelier/`). */
export function readPath(root: string, file: string) {
  return path.join(atelierDir(root), file)
}
