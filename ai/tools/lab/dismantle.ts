import { existsSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { revertLabSnapshot } from './commit'
import type { LabDismantleResult, LabExperiment } from './schema'
import { labFilePath, labsDir } from './store'

interface LabFilePayload {
  schemaVersion: 1
  frame: string
  experiments: LabExperiment[]
}

function posixRel(rootDir: string, target: string): string {
  return path.relative(rootDir, target).split(path.sep).join('/')
}

/**
 * Dismantle throwaway labs cleanly:
 * - Removes throwaway UI experiments for a frame, single experiment id, or all frames.
 * - Optionally reverts a throwaway code snapshot back to pre-lab bytes.
 * - Prunes cached Jev interpretations and empty `.atelier/labs` artifacts.
 */
export function dismantleLabs(
  rootDir: string,
  options: {
    frame?: string
    experimentId?: string
    all?: boolean
    restoreSnapshotId?: string
  } = {},
): LabDismantleResult {
  const dir = labsDir(rootDir)
  let removedExperiments = 0
  const removedFiles: string[] = []
  const restoredFiles: string[] = []
  let clearedCacheFiles = 0

  if (options.restoreSnapshotId) {
    restoredFiles.push(...revertLabSnapshot(rootDir, options.restoreSnapshotId))
  }

  if (!existsSync(dir)) {
    return { removedExperiments, removedFiles, restoredFiles, clearedCacheFiles }
  }

  const cacheDir = path.join(dir, '.cache')
  if (existsSync(cacheDir)) {
    for (const file of readdirSync(cacheDir)) {
      if (options.all || (options.frame && file.startsWith(`${options.frame}.`))) {
        unlinkSync(path.join(cacheDir, file))
        clearedCacheFiles += 1
      }
    }
    if (readdirSync(cacheDir).length === 0) {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  }

  const snapDir = path.join(dir, 'snapshots')
  if (options.all && existsSync(snapDir)) {
    for (const file of readdirSync(snapDir)) {
      const target = path.join(snapDir, file)
      unlinkSync(target)
      removedFiles.push(posixRel(rootDir, target))
    }
    if (readdirSync(snapDir).length === 0) {
      rmSync(snapDir, { recursive: true, force: true })
    }
  }

  const targetFiles = options.all
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
        .map((name) => path.join(dir, name))
    : options.frame
      ? [labFilePath(rootDir, options.frame)].filter((file) => existsSync(file))
      : []

  for (const file of targetFiles) {
    let payload: LabFilePayload
    try {
      payload = JSON.parse(readFileSync(file, 'utf8')) as LabFilePayload
    } catch {
      unlinkSync(file)
      removedFiles.push(posixRel(rootDir, file))
      continue
    }

    const kept = payload.experiments.filter((exp) => {
      if (options.experimentId) return exp.id !== options.experimentId
      // Default dismantle removes throwaway labs while leaving explicitly committed records if any unless all=true
      if (options.all) return false
      return exp.status !== 'throwaway'
    })

    removedExperiments += payload.experiments.length - kept.length

    if (kept.length === 0) {
      unlinkSync(file)
      removedFiles.push(posixRel(rootDir, file))
    } else if (kept.length !== payload.experiments.length) {
      writeFileSync(
        file,
        `${JSON.stringify({ ...payload, experiments: kept }, null, 2)}\n`,
        'utf8',
      )
    }
  }

  if (existsSync(dir) && readdirSync(dir).length === 0) {
    rmSync(dir, { recursive: true, force: true })
  }

  return { removedExperiments, removedFiles, restoredFiles, clearedCacheFiles }
}
