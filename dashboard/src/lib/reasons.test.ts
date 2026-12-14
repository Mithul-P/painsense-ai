import { describe, expect, it } from 'vitest'
import schema from '@shared/contract.schema.json'
import { REASONS, reasonLabel, reasonSource } from './reasons'

const contractCodes: string[] = schema.$defs.reason.enum

describe('reason labels', () => {
  it('has a label for every reason code in the contract, and no extras', () => {
    expect(Object.keys(REASONS).sort()).toEqual([...contractCodes].sort())
  })

  it.each(contractCodes)('%s maps to short readable English', (code) => {
    const label = reasonLabel(code)
    expect(label).not.toContain('_')
    expect(label.length).toBeLessThanOrEqual(24)
    expect(label[0]).toBe(label[0].toUpperCase())
    expect(reasonSource(code)).toMatch(/^(face|body|sound)$/)
  })

  it('spot checks', () => {
    expect(reasonLabel('brow_lowering')).toBe('Brows pulled down')
    expect(reasonLabel('groaning')).toBe('Groaning')
    expect(reasonLabel('heavy_breathing')).toBe('Heavy breathing')
  })

  it('still shows an unknown code from a newer bedside, as words', () => {
    expect(reasonLabel('jaw_clenching')).toBe('Jaw clenching')
    expect(reasonSource('jaw_clenching')).toBeNull()
  })
})
