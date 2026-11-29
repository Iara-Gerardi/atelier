import { createContext, useContext } from 'react'
import type { LabExperiment, LabSession, LabValues } from '../ai/tools/lab/schema'

export interface LabContextValue {
  enabled: boolean
  values: LabValues
  compareOriginal: boolean
  hotControlId: string | null
  session: LabSession | null
  experiments: LabExperiment[]
  setHoveredControlId: (id: string | null) => void
  setSelectedControlId: (id: string | null) => void
  setSession: (session: LabSession | null) => void
  setExperiments: (experiments: LabExperiment[]) => void
  refreshToken: number
}

const EMPTY: LabContextValue = {
  enabled: false,
  values: {},
  compareOriginal: false,
  hotControlId: null,
  session: null,
  experiments: [],
  setHoveredControlId: () => {},
  setSelectedControlId: () => {},
  setSession: () => {},
  setExperiments: () => {},
  refreshToken: 0,
}

export const LabContext = createContext<LabContextValue>(EMPTY)

export function useLab(): LabContextValue {
  return useContext(LabContext)
}
