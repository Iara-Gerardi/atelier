import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { shortHash } from '../personalize/hash'
import { labExperimentSchema, type LabExperiment, type LabValues } from './schema'

const labFileSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  frame: z.string().min(1),
  experiments: z.array(labExperimentSchema).default([]),
})

function safeFrameName(frame: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(frame)) {
    throw new Error(`Invalid frame name "${frame}"`)
  }
  return frame
}

export function labsDir(rootDir: string): string {
  return path.join(rootDir, '.atelier/labs')
}

export function labFilePath(rootDir: string, frame: string): string {
  return path.join(labsDir(rootDir), `${safeFrameName(frame)}.json`)
}

export function listLabExperiments(rootDir: string, frame?: string): LabExperiment[] {
  const dir = labsDir(rootDir)
  if (!existsSync(dir)) return []

  const files = frame
    ? [labFilePath(rootDir, frame)].filter((file) => existsSync(file))
    : readdirSync(dir)
        .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
        .map((name) => path.join(dir, name))

  const out: LabExperiment[] = []
  for (const file of files) {
    try {
      const parsed = labFileSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
      out.push(...parsed.experiments)
    } catch {
      // Skip malformed lab files without crashing workbench startup.
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function saveLabExperiment(
  rootDir: string,
  input: {
    id?: string
    name: string
    frame: string
    state: string
    variants: Record<string, string>
    values: LabValues
    sourceFingerprint: string
    status?: 'throwaway' | 'committed'
    snapshotId?: string
  },
): LabExperiment {
  const frame = safeFrameName(input.frame)
  const dir = labsDir(rootDir)
  mkdirSync(dir, { recursive: true })
  const filePath = labFilePath(rootDir, frame)

  let existing: LabExperiment[] = []
  if (existsSync(filePath)) {
    try {
      existing = labFileSchema.parse(JSON.parse(readFileSync(filePath, 'utf8'))).experiments
    } catch {
      existing = []
    }
  }

  const now = new Date().toISOString()
  const trimmedName = input.name.trim() || `${frame} lab`
  const id =
    input.id?.trim() ||
    `exp:${shortHash(`${frame}:${trimmedName}:${now}`).slice(0, 10)}`

  const prev = existing.find((item) => item.id === id)
  const record: LabExperiment = labExperimentSchema.parse({
    schemaVersion: 1,
    id,
    name: trimmedName,
    frame,
    state: input.state,
    variants: input.variants,
    values: input.values,
    sourceFingerprint: input.sourceFingerprint,
    status: input.status ?? prev?.status ?? 'throwaway',
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    snapshotId: input.snapshotId ?? prev?.snapshotId,
  })

  const next = [record, ...existing.filter((item) => item.id !== id)]
  writeFileSync(
    filePath,
    `${JSON.stringify({ schemaVersion: 1, frame, experiments: next }, null, 2)}\n`,
    'utf8',
  )
  return record
}

export function loadLabExperiment(
  rootDir: string,
  frame: string,
  id: string,
): LabExperiment | null {
  return listLabExperiments(rootDir, frame).find((item) => item.id === id) ?? null
}
