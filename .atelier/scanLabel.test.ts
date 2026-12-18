import { describe, expect, it } from 'vitest'
import { scanLabel } from './scanLabel'

describe('scan status label (A20)', () => {
  it('never says clean when there are notes', () => {
    expect(scanLabel('ok', { errors: 0, warnings: 0, info: 3 })).toBe('No errors · 3 notes')
    expect(scanLabel('ok', { errors: 0, warnings: 0, info: 1 })).toBe('No errors · 1 note')
  })
  it('lists every severity that has findings', () => {
    expect(scanLabel('ok', { errors: 2, warnings: 1, info: 138 })).toBe('2 errors · 1 warning · 138 notes')
    expect(scanLabel('ok', { errors: 0, warnings: 4, info: 0 })).toBe('4 warnings')
  })
  it('flags generated previews that are older than their sources', () => {
    expect(scanLabel('ok', { errors: 0, warnings: 0, info: 1 }, { stale: true })).toBe('No errors · 1 note · previews stale')
    expect(scanLabel('running', { errors: 0, warnings: 0, info: 1 }, { stale: true })).toBe('Scanning…')
  })
  it('says no findings only when there are none at all', () => {
    expect(scanLabel('ok', { errors: 0, warnings: 0, info: 0 })).toBe('No findings')
    expect(scanLabel('running', { errors: 1, warnings: 0, info: 0 })).toBe('Scanning…')
  })
})
