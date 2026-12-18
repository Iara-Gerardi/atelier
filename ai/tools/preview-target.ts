import { existsSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { atelierDir } from './layout'

/** Path of the workbench page, relative to the preview origin. */
export const WORKBENCH_PATH = '/.atelier/index.html'

/** Written by `atelier preview` so the MCP server and coverage find the running preview. */
export function previewStatePath(root: string): string {
  return path.join(atelierDir(root), 'generated/preview.json')
}

export interface PreviewState {
  url: string
  pid: number
}

export async function writePreviewState(root: string, state: PreviewState): Promise<string | null> {
  // Never create atelier/ before the project has opted in with `atelier init`.
  if (!existsSync(atelierDir(root))) return null
  const file = previewStatePath(root)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`)
  return file
}

export function clearPreviewState(root: string, pid = process.pid): void {
  const state = readPreviewState(root)
  if (state?.pid === pid) rmSync(previewStatePath(root), { force: true })
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM'
  }
}

export function readPreviewState(root: string): PreviewState | null {
  try {
    const state = JSON.parse(readFileSync(previewStatePath(root), 'utf8')) as PreviewState
    return typeof state.url === 'string' && typeof state.pid === 'number' ? state : null
  } catch {
    return null
  }
}

/**
 * Origin of the running preview: an explicit URL, then `ATELIER_URL`, then the
 * URL recorded by a live `atelier preview`, then `localhost:<configured port>`.
 */
export function resolvePreviewOrigin(root: string, options: { url?: string; port?: number } = {}): string {
  const explicit = options.url ?? process.env.ATELIER_URL
  if (explicit) return explicit.replace(/\/+$/, '').replace(/\/\.atelier\/index\.html$/, '')
  const state = readPreviewState(root)
  if (state && isAlive(state.pid)) return state.url.replace(/\/+$/, '')
  return `http://localhost:${options.port ?? 5173}`
}

export function workbenchUrl(origin: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString()
  return `${origin.replace(/\/+$/, '')}${WORKBENCH_PATH}${query ? `?${query}` : ''}`
}
